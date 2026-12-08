import type { AudioSignalFrame } from "../../types";
import {
  clamp,
  createSurface,
  easeIO,
  FONT_MONO,
  gauss,
  pick,
  qpt,
  rnd,
  rr,
  TAU,
  type Curve2D,
  type OffscreenSurface,
  type Point2D,
  type StageGeometry,
} from "./math";
import type { HalofluxParams } from "./params";

type Runner = {
  cv: Curve2D;
  t: number;
  sp: number;
  mode: number;
  px: number;
  py: number;
  b: boolean;
};

type CometLine =
  | { arc: true; r: number; a0: number; span: number }
  | { arc?: false; p0: Point2D; c: Point2D; p1: Point2D };

type Comet = {
  lines: CometLine[];
  life: number;
  hit: boolean;
  rot0: number;
  dur: number;
  win: number;
  glow: boolean;
  tint: boolean;
};

type LiveComet = {
  lines: Curve2D[];
  life: number;
  revision: number;
};

function cpt(l: CometLine, t: number, R: number): Point2D {
  if (!l.arc) return qpt(l, t);
  const r = l.r + (R - 2 - l.r) * t * t;
  const a = l.a0 + l.span * t;
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

function strokeComet(
  ctx: CanvasRenderingContext2D,
  lines: readonly CometLine[],
  t0: number,
  t1: number,
  steps: number,
  R: number,
) {
  ctx.beginPath();
  for (const l of lines) {
    for (let s = 0; s <= steps; s++) {
      const p = cpt(l, t0 + (t1 - t0) * (s / steps), R);
      if (s) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    }
  }
  ctx.stroke();
}

export class InnerWebLayer {
  private webBase: OffscreenSurface | null = null;
  private webLayers: OffscreenSurface[] = [];
  private trailC: OffscreenSurface | null = null;
  private curves: Curve2D[] = [];
  private runners: Runner[] = [];
  private comets: Comet[] = [];
  private pendingComets: number[] = [];
  private liveComet: LiveComet | null = null;
  private layerEnv = [0, 0, 0];
  private webRot = 0;
  private hasFilter = true;

  resize(geo: StageGeometry, params: HalofluxParams, hasFilter: boolean) {
    this.hasFilter = hasFilter;
    this.buildWeb(geo, params);
    const size = 2 * geo.R + 4;
    this.trailC = createSurface(size, size, Math.min(geo.DPR, 1.5));
    this.runners = [];
    for (let i = 0; i < params.runnerCount; i++) {
      this.runners.push(this.newRunner(true, params));
    }
    this.comets = [];
    this.pendingComets = [];
    this.liveComet = null;
  }

  rebuildWeb(geo: StageGeometry, params: HalofluxParams) {
    this.buildWeb(geo, params);
  }

  private buildWeb(geo: StageGeometry, params: HalofluxParams) {
    const { R, W, H, DPR } = geo;
    const size = 2 * R + 4;
    const d = Math.min(DPR, 1.5);
    this.webBase = createSurface(size, size, d);
    this.webLayers = [0, 1, 2].map(() => createSurface(size, size, d));
    const all = [this.webBase, ...this.webLayers];
    all.forEach((c) => c.x.translate(R + 2, R + 2));

    const b = this.webBase.x;
    b.beginPath();
    b.arc(0, 0, R, 0, TAU);
    const g = b.createRadialGradient(0, 0, R * 0.2, 0, 0, R);
    g.addColorStop(0, "#111215");
    g.addColorStop(1, "#0c0d0f");
    b.fillStyle = g;
    b.fill();

    all.forEach((c) => {
      c.x.save();
      c.x.beginPath();
      c.x.arc(0, 0, R, 0, TAU);
      c.x.clip();
    });

    this.curves = [];
    const N = Math.min(2600, Math.round(1000 + (W * H) / 800));
    for (let i = 0; i < N; i++) {
      const a1 = rnd() * TAU;
      const a2 = a1 + rr(0.6, Math.PI * 1.4);
      const p0 = { x: Math.cos(a1) * R, y: Math.sin(a1) * R };
      const p1 = { x: Math.cos(a2) * R, y: Math.sin(a2) * R };
      const cr = Math.sqrt(rnd()) * R * 0.9;
      const ca = rnd() * TAU;
      const c = { x: Math.cos(ca) * cr, y: Math.sin(ca) * cr };
      this.curves.push({ p0, c, p1 });

      const layer = rnd() < 0.7 ? -1 : (rnd() * 3) | 0;
      const x = layer < 0 ? b : this.webLayers[layer].x;
      const al = Math.min(
        1,
        (layer < 0
          ? 0.03 + Math.pow(rnd(), 3) * 0.28
          : 0.08 + Math.pow(rnd(), 2) * 0.35) * params.webBright,
      );
      const k = rnd();
      x.strokeStyle =
        k < 0.05
          ? `rgba(240,166,198,${al})`
          : k < 0.1
            ? `rgba(180,170,235,${al})`
            : `rgba(228,231,238,${al})`;
      x.lineWidth = rr(0.4, 1.1);
      x.beginPath();
      x.moveTo(p0.x, p0.y);
      x.quadraticCurveTo(c.x, c.y, p1.x, p1.y);
      x.stroke();
    }

    b.font = `6px ${FONT_MONO}`;
    b.textBaseline = "middle";
    for (let i = 0; i < 70; i++) {
      const rNode = Math.sqrt(rnd()) * R * 0.92;
      const a = rnd() * TAU;
      const px = Math.cos(a) * rNode;
      const py = Math.sin(a) * rNode;
      const s = rr(2, 4.5);
      b.strokeStyle = `rgba(235,238,244,${rr(0.35, 0.8)})`;
      b.lineWidth = 0.8;
      b.beginPath();
      b.arc(px, py, s, 0, TAU);
      b.stroke();
      if (rnd() < 0.4) {
        b.beginPath();
        b.arc(px + s * 2.2, py, s * 0.8, 0, TAU);
        b.stroke();
      }
      if (rnd() < 0.35) {
        b.fillStyle = "rgba(200,204,212,.5)";
        b.fillText("n" + ((rnd() * 99) | 0), px + 7, py);
      }
    }

    for (let k = 0; k < 3; k++) {
      const rad = R * rr(0.45, 0.85);
      const a0 = rr(0, TAU);
      const cnt = 22 + ((rnd() * 14) | 0);
      b.strokeStyle = "rgba(235,238,244,.55)";
      b.lineWidth = 0.8;
      for (let i = 0; i < cnt; i++) {
        const a = a0 + i * 0.022;
        b.beginPath();
        b.arc(Math.cos(a) * rad, Math.sin(a) * rad, 2.2, 0, TAU);
        b.stroke();
      }
    }
    all.forEach((c) => c.x.restore());

    if (this.hasFilter && params.webBlur > 0) {
      all.forEach((c, i) => {
        const orig = document.createElement("canvas");
        orig.width = c.width;
        orig.height = c.height;
        orig.getContext("2d")?.drawImage(c, 0, 0);
        const x = c.x;
        x.save();
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.clearRect(0, 0, c.width, c.height);
        x.filter = `blur(${(i ? 0.5 : 1) * params.webBlur * d}px)`;
        x.drawImage(orig, 0, 0);
        x.filter = "none";
        x.globalAlpha = Math.max(0.15, 1 - params.webBlur * 0.3);
        x.drawImage(orig, 0, 0);
        x.restore();
      });
    }
  }

  private newRunner(init: boolean, params: HalofluxParams): Runner {
    const cv = pick(this.curves);
    const t = init ? rnd() : 0;
    const p = qpt(cv, t);
    const k = rnd();
    let mode: number;
    let sp: number;
    if (rnd() > params.runnerVariety) {
      mode = 1;
      sp = rr(0.12, 0.38);
    } else if (k < 0.3) {
      mode = 0;
      sp = rr(0.15, 0.28);
    } else if (k < 0.65) {
      mode = 1;
      sp = rr(0.1, 0.3);
    } else if (k < 0.8) {
      mode = 0;
      sp = rr(0.04, 0.08);
    } else if (k < 0.92) {
      mode = 0;
      sp = rr(0.5, 0.85);
    } else {
      mode = 2;
      sp = rr(0.06, 0.12);
    }
    return { cv, t, sp, mode, px: p.x, py: p.y, b: rnd() < 0.1 };
  }

  onDemoBeat(beatN: number, geo: StageGeometry, ringRot: number, params: HalofluxParams) {
    const n = Math.round(
      (beatN % 4 === 0 ? params.cometBurst : params.cometPerBeat) *
        rr(0.6, 1.4),
    );
    for (let i = 0; i < n; i++) {
      this.pendingComets.push(i * rr(0.03, 0.09));
    }
    this.layerEnv[(rnd() * 3) | 0] = 1;
    if (beatN % 4 === 0) {
      this.layerEnv = this.layerEnv.map(() => rr(0.6, 1));
    }
    if (n > 0 && this.pendingComets[0] <= 0) {
      this.pendingComets.shift();
      this.spawnComet(geo, ringRot, params);
    }
  }

  onAudioOnset(
    onset: number,
    geo: StageGeometry,
    ringRot: number,
    params: HalofluxParams,
  ) {
    const ar = params.audioReact;
    if (ar <= 0) return;
    const isHeavy = onset >= 0.58;
    const baseCount = isHeavy ? params.cometBurst * 0.75 : params.cometPerBeat;
    const n = Math.max(
      1,
      Math.round(baseCount * (0.45 + 0.75 * onset) * Math.min(1.5, ar)),
    );
    for (let i = 0; i < n; i++) {
      this.pendingComets.push(i * rr(0.025, 0.08));
    }
    if (this.pendingComets[0] <= 0) {
      this.pendingComets.shift();
      this.spawnComet(geo, ringRot, params);
    }
    this.layerEnv[(rnd() * 3) | 0] = Math.min(1, 0.55 + onset * 0.45);
    if (isHeavy) {
      this.layerEnv = this.layerEnv.map(() => rr(0.55, 1));
    }
  }

  private spawnComet(geo: StageGeometry, ringRot: number, params: HalofluxParams) {
    const { R, thV } = geo;
    const lines: CometLine[] = [];
    const n = Math.max(2, Math.round((8 + ((rnd() * 12) | 0)) * params.cometLines));
    if (rnd() < 0.6) {
      const rad = R * rr(0.55, 0.9);
      const a0 = rr(-thV, thV) * 0.85;
      const span = rr(0.35, 0.9) * (rnd() < 0.5 ? -1 : 1);
      const gap = rr(2.6, 4.4) * params.cometWidth;
      for (let k = 0; k < n; k++) {
        lines.push({
          arc: true,
          r: rad - k * gap + gauss() * 0.6,
          a0: a0 + gauss() * 0.01,
          span,
        });
      }
    } else {
      const ang = rr(-thV, thV) * 0.8;
      const oa = ang + rr(-1.3, 1.3);
      const orad = R * rr(0.25, 0.75);
      const o = { x: Math.cos(oa) * orad, y: Math.sin(oa) * orad };
      const spread = rr(0.08, 0.25) * params.cometWidth;
      const bend = rr(0.2, 0.5) * (rnd() < 0.5 ? -1 : 1);
      for (let i = 0; i < n; i++) {
        const ta = ang + (i / n - 0.5) * spread;
        const p1 = { x: Math.cos(ta) * (R - 2), y: Math.sin(ta) * (R - 2) };
        const p0 = { x: o.x + gauss() * 10, y: o.y + gauss() * 10 };
        const mx = (p0.x + p1.x) / 2;
        const my = (p0.y + p1.y) / 2;
        const dx = p1.x - p0.x;
        const dy = p1.y - p0.y;
        lines.push({
          p0,
          c: {
            x: mx - dy * bend + gauss() * 8,
            y: my + dx * bend + gauss() * 8,
          },
          p1,
        });
      }
    }
    this.comets.push({
      lines,
      life: 0,
      hit: false,
      rot0: ringRot,
      dur: rr(0.4, 0.85) / Math.max(0.1, params.cometSpeed),
      win: rr(0.22, 0.4),
      glow: rnd() < 0.4,
      tint: rnd() < 0.15,
    });
  }

  private launchLiveComet(
    geo: StageGeometry,
    cam: { x: number; y: number; z: number },
    audio: AudioSignalFrame,
  ) {
    const { W, H, cx, cy, R } = geo;
    const z = cam.z;
    const y = clamp(cam.y - cy + rr(-0.13, 0.13) * (H / z), -0.4 * R, 0.4 * R);
    const rimSq =
      (R - 12 / z) ** 2 - (y + Math.sign(y || 1) * H * (0.13 / z)) ** 2;
    if (rimSq <= 0) return;
    const rim = Math.sqrt(rimSq);
    const left = cam.x - cx - (W * 0.46) / z;
    const right = Math.min(rim, cam.x - cx + (W * 0.44) / z);
    const span = right - left;
    if (span * z < 45) return;
    const rise = Math.min(span * 0.25, (H * 0.095) / z) * (y > 0 ? -1 : 1);
    const lines: Curve2D[] = Array.from({ length: 7 }, (_, i) => {
      const offset = ((i - 3) * 2.9) / z;
      return {
        p0: { x: left + span * 0.14, y: y + offset },
        c: { x: right - span * 0.52, y: y + rise * 2.1 + offset * 1.6 },
        p1: { x: right - span * 0.04, y: y - rise * 0.32 + offset * 0.42 },
      };
    });
    this.liveComet = { lines, life: 0, revision: audio.revision };
  }

  update(
    dt: number,
    env: number,
    audio: AudioSignalFrame,
    geo: StageGeometry,
    cam: { x: number; y: number; z: number },
    ringRot: number,
    params: HalofluxParams,
  ) {
    if (audio.active && audio.accent && params.audioComet > 0) {
      this.launchLiveComet(geo, cam, audio);
    }
    for (let i = this.pendingComets.length - 1; i >= 0; i--) {
      this.pendingComets[i] -= dt;
      if (this.pendingComets[i] <= 0) {
        this.pendingComets.splice(i, 1);
        this.spawnComet(geo, ringRot, params);
      }
    }
    const allowTrickle = !audio.active || (audio.audible && params.audioReact > 0);
    if (allowTrickle && rnd() < dt * params.cometTrickle) {
      this.spawnComet(geo, ringRot, params);
    }
    this.webRot += dt * (0.03 + env * 0.12) * params.webSpin;
    for (let k = 0; k < 3; k++) {
      this.layerEnv[k] *= Math.exp(-dt * 2.2);
    }
  }

  drawWebAndRunners(
    S: CanvasRenderingContext2D,
    dt: number,
    env: number,
    audio: AudioSignalFrame,
    geo: StageGeometry,
    params: HalofluxParams,
  ) {
    if (!this.webBase || !this.trailC || this.curves.length === 0) return;
    const { cx, cy, R } = geo;
    const ws = 2 * R + 4;
    const ar = audio.active ? params.audioReact : 0;

    S.save();
    S.translate(cx, cy);
    S.rotate(this.webRot);
    S.drawImage(this.webBase, -R - 2, -R - 2, ws, ws);
    S.globalCompositeOperation = "lighter";
    this.webLayers.forEach((c, k) => {
      const pulseLevel = audio.active
        ? 0.32 * audio.mesh + (audio.audible ? 0.48 * ar * audio.loudness : 0)
        : this.layerEnv[k];
      S.globalAlpha = Math.min(
        1,
        params.webPulseBase + params.webPulseAmp * pulseLevel,
      );
      S.drawImage(c, -R - 2, -R - 2, ws, ws);
    });
    S.globalAlpha = 1;

    const tx = this.trailC.x;
    const surge = 0.5 + 2.5 * env;
    const targetRunners = Math.max(0, Math.round(params.runnerCount));
    while (this.runners.length < targetRunners) {
      this.runners.push(this.newRunner(true, params));
    }
    if (this.runners.length > targetRunners) {
      this.runners.length = targetRunners;
    }

    tx.globalCompositeOperation = "destination-out";
    tx.fillStyle = `rgba(0,0,0,${0.05 + env * 0.05})`;
    tx.fillRect(0, 0, ws, ws);
    tx.globalCompositeOperation = "source-over";
    tx.save();
    tx.translate(R + 2, R + 2);
    tx.lineCap = "round";
    for (let i = 0; i < this.runners.length; i++) {
      const r = this.runners[i];
      r.t +=
        dt *
        params.runnerSpeed *
        (r.mode === 1
          ? r.sp * surge
          : r.mode === 2
            ? r.sp + 1.3 * r.t * r.t
            : r.sp);
      if (r.t >= 1) {
        this.runners[i] = this.newRunner(false, params);
        continue;
      }
      const p = qpt(r.cv, r.t);
      tx.strokeStyle = r.b
        ? `rgba(240,166,198,${Math.min(1, 0.9 * params.runnerBright)})`
        : `rgba(250,251,255,${Math.min(1, 0.75 * params.runnerBright)})`;
      tx.lineWidth = (r.b ? 1.3 : 0.9) * params.runnerWidth;
      tx.beginPath();
      tx.moveTo(r.px, r.py);
      tx.lineTo(p.x, p.y);
      tx.stroke();
      r.px = p.x;
      r.py = p.y;
    }
    tx.restore();
    S.drawImage(this.trailC, -R - 2, -R - 2, ws, ws);
    S.restore();
  }

  drawComets(
    S: CanvasRenderingContext2D,
    G: CanvasRenderingContext2D,
    dt: number,
    audio: AudioSignalFrame,
    geo: StageGeometry,
    ringRot: number,
    params: HalofluxParams,
    onRimHit: (ang: number) => void,
  ) {
    const { cx, cy, R } = geo;
    S.save();
    S.translate(cx, cy);
    S.globalCompositeOperation = "lighter";
    S.lineCap = "round";
    G.save();
    G.translate(cx, cy);
    for (let i = this.comets.length - 1; i >= 0; i--) {
      const c = this.comets[i];
      c.life += dt;
      const p = easeIO(Math.min(1, c.life / c.dur));
      const head = Math.min(1, p * (1 + c.win));
      const tail = Math.max(0, p * (1 + c.win) - c.win);
      const fade =
        c.life > c.dur ? Math.max(0, 1 - (c.life - c.dur) / 0.25) : 1;
      if (fade <= 0) {
        this.comets.splice(i, 1);
        continue;
      }
      const cr = params.cometFollow ? ringRot - c.rot0 : 0;
      if (head >= 1 && !c.hit) {
        c.hit = true;
        const pe = cpt(c.lines[c.lines.length >> 1], 1, R);
        onRimHit(Math.atan2(pe.y, pe.x) + cr);
      }
      S.save();
      S.rotate(cr);
      G.save();
      G.rotate(cr);
      const col = c.tint ? "200,190,250" : "255,255,255";
      S.strokeStyle = `rgba(${col},${Math.min(1, 0.5 * fade * params.cometBright)})`;
      S.lineWidth = 1;
      strokeComet(S, c.lines, tail, head, 18, R);
      const hs = head - (head - tail) * 0.35;
      S.strokeStyle = `rgba(${col},${Math.min(1, fade * params.cometBright)})`;
      S.lineWidth = 1.7;
      strokeComet(S, c.lines, hs, head, 8, R);
      if (c.glow && params.cometGlow > 0) {
        G.strokeStyle = `rgba(${col},${Math.min(1, 0.5 * fade * params.cometGlow)})`;
        G.lineWidth = 2.8;
        strokeComet(G, c.lines, hs, head, 6, R);
      }
      G.restore();
      S.restore();
    }
    G.restore();
    S.restore();
  }

  drawLiveComet(
    S: CanvasRenderingContext2D,
    dt: number,
    audio: AudioSignalFrame,
    geo: StageGeometry,
    camZ: number,
    params: HalofluxParams,
  ) {
    if (!this.liveComet) return;
    if (
      !audio.audible ||
      this.liveComet.revision !== audio.revision ||
      params.audioComet <= 0
    ) {
      this.liveComet = null;
      return;
    }
    const t = ((this.liveComet.life += dt) * params.cometSpeed) / 0.64;
    if (t >= 1) {
      this.liveComet = null;
      return;
    }
    const progress = t * 1.35;
    const head = Math.min(1, progress);
    const tail = Math.max(0, progress - 0.35);
    const alpha = Math.min(1, t / 0.08, (1 - t) / 0.19) * params.audioComet;
    S.save();
    S.translate(geo.cx, geo.cy);
    S.beginPath();
    S.arc(0, 0, geo.R - 2, 0, TAU);
    S.clip();
    S.globalCompositeOperation = "source-over";
    S.strokeStyle = "#fff";
    S.lineWidth = 1 / camZ;
    S.lineCap = "round";
    for (let i = 0; i < this.liveComet.lines.length; i++) {
      const stagger = 0.035 * Math.abs(i - 3);
      S.globalAlpha = alpha * (1 - 0.13 * Math.abs(i - 3));
      const start = Math.max(0, tail - stagger);
      const end = Math.max(0, head - stagger);
      if (end > start) {
        strokeComet(S, [this.liveComet.lines[i]], start, end, 20, geo.R);
      }
    }
    S.restore();
  }

  dispose() {
    this.webBase = null;
    this.webLayers = [];
    this.trailC = null;
    this.curves = [];
    this.runners = [];
    this.comets = [];
    this.pendingComets = [];
    this.liveComet = null;
  }
}
