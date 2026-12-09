import type { AudioSignalFrame } from "../../types";
import {
  clamp,
  createSurface,
  easeO,
  gauss,
  hash,
  normA,
  pick,
  rnd,
  rr,
  TAU,
  type OffscreenSurface,
  type StageGeometry,
} from "./math";
import type { HalofluxParams } from "./params";

type Wedge = {
  i0: number;
  n: number;
  base: number;
  len: number;
  kick: number;
  ph: number;
  ph2: number;
  f1: number;
  f2: number;
  lum: number;
  tint: number;
  lwK: number;
  lenS: number;
  prof: number[];
  pf: number[];
  pp: number[];
  ds: number[];
  dsp: number;
  flow: number;
  vis?: boolean;
};

type StrandLayer = {
  step: number;
  rotK: number;
  lumK: number;
  lw: number;
  lenK: number;
  solidK: number;
  wedges: Wedge[];
  off: number;
  dyn: "soft" | "bounce";
};

type Haze = {
  a: number;
  w: number;
  len: number;
  cur: number;
  age: number;
  life: number;
  alpha: number;
  tint: number;
  drift: number;
  seed?: number;
};

type Flare = {
  a: number;
  w: number;
  len: number;
  age: number;
  life: number;
  alpha: number;
  seed?: number;
};

type Pulse = {
  c: number;
  v: number;
  w: number;
  amp: number;
  life: number;
  L: number;
};

type Flyer = {
  a: number;
  len: number;
  r: number;
  sp: number;
  lw: number;
  lv: number;
  tint: number;
  burst: boolean;
};

type FlyBand = {
  a: number;
  w: number;
  life: number;
};

type WaveRing = {
  age: number;
  strength: number;
  doubleRing: boolean;
};

function parseRgbString(rgb: string | null): [number, number, number] | null {
  if (!rgb) return null;
  const parts = rgb.split(",").map((p) => Number(p.trim()));
  if (parts.length !== 3 || parts.some((v) => !Number.isFinite(v))) return null;
  return [
    clamp(Math.round(parts[0]), 0, 255),
    clamp(Math.round(parts[1]), 0, 255),
    clamp(Math.round(parts[2]), 0, 255),
  ];
}

function mixRgb(
  base: [number, number, number],
  target: [number, number, number] | null,
  t: number,
): [number, number, number] {
  if (!target || t <= 0) return base;
  const k = clamp(t, 0, 1);
  return [
    Math.round(base[0] + (target[0] - base[0]) * k),
    Math.round(base[1] + (target[1] - base[1]) * k),
    Math.round(base[2] + (target[2] - base[2]) * k),
  ];
}

const rgbStr = (c: [number, number, number], a: number) =>
  `rgba(${c[0]},${c[1]},${c[2]},${a})`;

const OSTEP = 0.0038;
const EDGE_A = [0.28, 0.62, 1];
const FLY_A = [0.16, 0.36, 0.7];

function makeProfile(n: number): number[] {
  const prof: number[] = [];
  let v = rr(0.45, 1);
  let run = 0;
  for (let k = 0; k < n; k++) {
    if (run-- <= 0) {
      v = clamp(v + gauss() * 0.4, 0.22, 1);
      run = 2 + ((rnd() * 5) | 0);
    }
    prof.push(clamp(v + gauss() * 0.07, 0.18, 1));
  }
  return prof;
}

function makeStrandLayer(
  stepDeg: number,
  rotK: number,
  lumK: number,
  lw: number,
  lenK: number,
  solidK: number,
  cover: number,
  nMin: number,
  nMax: number,
  brightP: number,
  dyn: "soft" | "bounce",
): StrandLayer {
  const step = (stepDeg * Math.PI) / 180;
  const nb = Math.floor(TAU / step);
  const ws: Wedge[] = [];
  const count = Math.round((nb * cover) / ((nMin + nMax) / 2));
  for (let j = 0; j < count; j++) {
    const n = nMin + ((rnd() * (nMax - nMin)) | 0);
    const bright = rnd() < brightP;
    const i0 = (rnd() * nb) | 0;
    ws.push({
      i0,
      n,
      base: rr(0.35, 1),
      len: rr(0.1, 0.5),
      kick: 0,
      ph: rnd() * TAU,
      ph2: rnd() * TAU,
      f1: rr(0.22, 0.6),
      f2: rr(0.8, 1.7),
      lum: bright ? rr(0.75, 1) : rr(0.16, 0.55),
      tint: rnd() < 0.5 ? 1 : 0,
      lwK: rnd() < 0.2 ? rr(1.35, 2.1) : rr(0.6, 1.15),
      lenS: rr(0.6, 1.25),
      prof: makeProfile(n),
      pf: Array.from({ length: n }, () => rr(1, 4)),
      pp: Array.from({ length: n }, () => rnd() * TAU),
      ds: Array.from({ length: n }, () => rnd()),
      dsp: rr(0.7, 1.8),
      flow: 0,
    });
  }
  return { step, rotK, lumK, lw, lenK, solidK, wedges: ws, off: rnd() * TAU, dyn };
}

function hazeEnv(h: Haze) {
  const a = Math.min(1, h.age / 0.12);
  const o = h.age > h.life ? Math.max(0, 1 - (h.age - h.life) / 0.6) : 1;
  return a * o * (0.85 + 0.15 * Math.sin(h.age * 30));
}

function radialLines(
  S: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  a0: number,
  a1: number,
  st: number,
  r0: number,
  L: number,
  seed: number,
  lo: number,
) {
  S.beginPath();
  let k = 0;
  for (let a = a0; a < a1; a += st, k++) {
    const l = L * (lo + (1 - lo) * hash(k + seed));
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    S.moveTo(cx + ca * r0, cy + sa * r0);
    S.lineTo(cx + ca * (r0 + l), cy + sa * (r0 + l));
  }
}

export class OuterFieldLayer {
  private laneC: OffscreenSurface | null = null;
  private strandLayers: StrandLayer[] = [];
  private wedges: Wedge[] = [];
  private hazes: Haze[] = [];
  private flares: Flare[] = [];
  private pulses: Pulse[] = [];
  private flyers: Flyer[] = [];
  private flyBands: FlyBand[] = [];
  private pendingBursts: number[] = [];
  private waves: WaveRing[] = [];
  private waveRevision = -1;
  private gradients: Record<string, CanvasGradient> = {};
  private lastPaletteKey = "";
  private activeAccentRgb: [number, number, number] | null = null;
  private activeCoverTint = 0;

  build(S: CanvasRenderingContext2D, geo: StageGeometry, ringRot: number, params: HalofluxParams) {
    this.buildLanes(geo);
    this.strandLayers = [
      makeStrandLayer(0.22, 0.45, 0.3, 0.55, 1.15, 0.9, 1.1, 20, 90, 0.2, "soft"),
      makeStrandLayer(0.16, 0.75, 0.58, 0.8, 1.05, 0.7, 0.9, 14, 70, 0.28, "soft"),
      makeStrandLayer(0.12, 1.0, 1.0, 1.0, 1.0, 0.5, 0.75, 12, 60, 0.32, "soft"),
      makeStrandLayer(0.45, 1.0, 0.5, 1.8, 0.8, 0.6, 0.35, 4, 16, 0.3, "soft"),
      makeStrandLayer(0.12, 1.0, 0.85, 1.0, 1.0, 0.5, 0.55, 14, 70, 0.32, "bounce"),
    ];
    this.wedges = this.strandLayers[2].wedges.concat(this.strandLayers[4].wedges);
    this.hazes = [];
    this.flares = [];
    this.pulses = [];
    this.pendingBursts = [];
    this.waves = [];
    this.lastPaletteKey = "";
    this.updatePalette(S, geo, null, params.coverTint);
    for (let i = 0; i < 14; i++) this.spawnHaze(true, geo, ringRot);
    this.initFlyers(geo, ringRot, params);
  }

  updatePalette(
    S: CanvasRenderingContext2D,
    geo: StageGeometry,
    accentRgb: string | null,
    coverTint: number,
  ) {
    const roundedTint = Math.round(clamp(coverTint, 0, 1) * 100) / 100;
    const key = `${accentRgb ?? "none"}:${roundedTint}:${Math.round(geo.RO)}:${Math.round(geo.RMAX)}`;
    if (key === this.lastPaletteKey && this.gradients.s0) return;
    this.lastPaletteKey = key;

    const parsed = parseRgbString(accentRgb);
    this.activeAccentRgb = parsed;
    this.activeCoverTint = roundedTint;

    const { cx, cy, RO, RMAX } = geo;
    const mkG = (stops: [number, string][], r1: number) => {
      const g = S.createRadialGradient(cx, cy, RO, cx, cy, r1);
      stops.forEach((s) => g.addColorStop(s[0], s[1]));
      return g;
    };

    const s1a = mixRgb([240, 236, 255], parsed, roundedTint * 0.45);
    const s1b = mixRgb([196, 182, 244], parsed, roundedTint * 0.82);
    const s1c = mixRgb([160, 140, 228], parsed, roundedTint);

    const s2a = mixRgb([225, 245, 242], parsed, roundedTint * 0.35);
    const s2b = mixRgb([176, 214, 210], parsed, roundedTint * 0.65);
    const s2c = mixRgb([140, 180, 186], parsed, roundedTint * 0.85);

    this.gradients = {
      s0: mkG([[0, "rgba(248,248,255,1)"], [0.35, "rgba(228,226,242,.8)"], [1, "rgba(190,190,214,.3)"]], RMAX * 0.95),
      s1: mkG([[0, rgbStr(s1a, 1)], [0.3, rgbStr(s1b, 0.82)], [1, rgbStr(s1c, 0.3)]], RMAX * 0.95),
      s2: mkG([[0, rgbStr(s2a, 1)], [0.3, rgbStr(s2b, 0.8)], [1, rgbStr(s2c, 0.3)]], RMAX * 0.95),
    };
  }

  private buildLanes(geo: StageGeometry) {
    const { W, H, DPR, cx, cy, RO, RMAX, thS } = geo;
    this.laneC = createSurface(W, H, DPR);
    const x = this.laneC.x;
    for (let i = 0; i < 700; i++) {
      const a = rr(-thS, thS);
      x.strokeStyle = `rgba(210,205,235,${rr(0.01, 0.035)})`;
      x.lineWidth = rr(0.5, 1);
      const r0 = RO + 4;
      const r1 = rr(RO + 60, RMAX * 0.8);
      x.beginPath();
      x.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      x.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      x.stroke();
    }
  }

  initFlyers(geo: StageGeometry, ringRot: number, params: HalofluxParams) {
    this.flyBands = Array.from({ length: 7 }, () => ({
      a: rr(-geo.thS, geo.thS),
      w: rr(0.01, 0.05),
      life: rr(2, 6),
    }));
    const count = Math.round(Math.min(750, 320 + geo.W * 0.25) * params.flyerCount);
    this.flyers = Array.from({ length: count }, () =>
      this.newFlyer(true, geo, ringRot),
    );
  }

  private newFlyer(init: boolean, geo: StageGeometry, ringRot: number): Flyer {
    let a: number;
    if (rnd() < 0.5 && this.flyBands.length > 0) {
      const b = pick(this.flyBands);
      a = b.a + gauss() * b.w;
    } else {
      a = rr(-geo.thS, geo.thS);
    }
    return {
      a: a - ringRot,
      len: 20 + Math.pow(rnd(), 2) * 320,
      r: init ? rr(geo.RO, geo.RMAX) : geo.RO + rr(0, 25),
      sp: rr(260, 900),
      lw: rnd() < 0.08 ? rr(1.2, 1.7) : rr(0.5, 1),
      lv: rnd() < 0.12 ? 1 : 0,
      tint: rnd() < 0.22 ? 1 : 0,
      burst: false,
    };
  }

  private spawnFlyBurst(geo: StageGeometry, ringRot: number, params: HalofluxParams) {
    const a = rr(-geo.thS, geo.thS) * 0.95;
    const n = Math.max(1, Math.round((14 + ((rnd() * 30) | 0)) * params.burstSize));
    const spread = rr(0.01, 0.045);
    const sp = rr(450, 1150);
    const len = rr(70, 320);
    const r0 = geo.RO + rr(0, 8);
    const tint = rnd() < 0.3 ? 1 : 0;
    const lv = rnd() < 0.45 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      this.flyers.push({
        a: a + (i / n - 0.5) * spread + gauss() * 0.0015 - ringRot,
        len: len * rr(0.7, 1.15),
        r: r0 - rr(0, len * 0.35),
        sp: sp * rr(0.92, 1.08),
        lw: rnd() < 0.2 ? 1.3 : rr(0.6, 1),
        lv,
        tint,
        burst: true,
      });
    }
  }

  private spawnHaze(init: boolean, geo: StageGeometry, ringRot: number) {
    const k = rnd();
    this.hazes.push({
      a: rr(-geo.thS, geo.thS) - ringRot,
      w: rnd() < 0.7 ? rr(0.015, 0.07) : rr(0.08, 0.18),
      len: rr(0.35, 1),
      cur: init ? rr(0.2, 0.8) : 0,
      age: init ? rr(0, 0.5) : 0,
      life: rr(0.35, 1.6),
      alpha: rr(0.12, 0.42),
      tint: k < 0.55 ? 0 : k < 0.85 ? 1 : 2,
      drift: rr(-0.04, 0.04),
    });
  }

  private spawnFlare(a: number | null, geo: StageGeometry, ringRot: number) {
    this.flares.push({
      a: a == null ? rr(-geo.thS, geo.thS) * 0.95 - ringRot : a,
      w: rr(0.006, 0.04),
      len: rr(18, 110),
      age: 0,
      life: rr(0.2, 0.55),
      alpha: rr(0.6, 1),
    });
  }

  onDemoBeat(beatN: number, geo: StageGeometry, ringRot: number, params: HalofluxParams) {
    const dir = rnd() < 0.5 ? 1 : -1;
    const big = beatN % 8 === 0;
    const life = rr(1.2, 2.0);
    this.pulses.push({
      c: dir > 0 ? -geo.thS - 0.15 : geo.thS + 0.15,
      v: dir * rr(0.7, 1.6) * (big ? 0.7 : 1),
      w: big ? rr(0.25, 0.4) : rr(0.05, 0.16),
      amp: big ? 1 : rr(0.45, 0.9),
      life,
      L: life,
    });

    const nb = Math.round(
      (beatN % 4 === 0 ? 3 + ((rnd() * 2) | 0) : 1 + ((rnd() * 2) | 0)) *
        params.burstRate,
    );
    for (let i = 0; i < nb; i++) {
      this.pendingBursts.push(i * rr(0.02, 0.12));
    }

    if (this.wedges.length > 0) {
      for (let i = 0; i < 2 + ((rnd() * 5) | 0); i++) {
        const w = pick(this.wedges);
        w.kick = rr(0.4, 1);
        if (rnd() < 0.5) w.prof = makeProfile(w.n);
      }
      for (let i = 0; i < 2; i++) {
        const w = pick(this.wedges);
        w.lum = rnd() < 0.4 ? rr(0.8, 1) : rr(0.25, 0.6);
      }
    }

    const nh = beatN % 4 === 0 ? 5 + ((rnd() * 4) | 0) : 1 + ((rnd() * 3) | 0);
    for (let i = 0; i < Math.round((nh * params.hazeCount) / 8); i++) {
      this.spawnHaze(false, geo, ringRot);
    }
    const nf = Math.round((1 + ((rnd() * 4) | 0)) * params.flareRate);
    for (let i = 0; i < nf; i++) {
      this.spawnFlare(
        this.hazes.length && rnd() < 0.6 ? pick(this.hazes).a : null,
        geo,
        ringRot,
      );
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

    const dir = rnd() < 0.5 ? 1 : -1;
    const big = onset >= 0.62;
    const life = rr(1.0, 1.8);
    this.pulses.push({
      c: dir > 0 ? -geo.thS - 0.15 : geo.thS + 0.15,
      v: dir * rr(0.8, 1.7) * (big ? 0.75 : 1),
      w: big ? rr(0.24, 0.4) : rr(0.06, 0.18),
      amp: clamp((big ? 1 : rr(0.5, 0.95)) * ar, 0, 1.3),
      life,
      L: life,
    });

    const nb = Math.max(
      1,
      Math.round((big ? 2.5 : 1.2) * params.burstRate * (0.45 + 0.65 * onset)),
    );
    for (let i = 0; i < nb; i++) {
      this.pendingBursts.push(i * rr(0.02, 0.1));
    }

    if (this.wedges.length > 0) {
      const kicks = Math.max(2, Math.round(5 * onset));
      for (let i = 0; i < kicks; i++) {
        const w = pick(this.wedges);
        w.kick = clamp(rr(0.45, 1) * (0.6 + 0.6 * onset) * ar, 0, 1.2);
        if (rnd() < 0.4) w.prof = makeProfile(w.n);
      }
      for (let i = 0; i < 2; i++) {
        const w = pick(this.wedges);
        w.lum = rnd() < 0.45 ? rr(0.8, 1) : rr(0.3, 0.65);
      }
    }

    const nh = big ? 4 : 2;
    for (let i = 0; i < Math.round((nh * params.hazeCount) / 8); i++) {
      if (this.hazes.length < Math.max(8, params.hazeCount * 1.5)) {
        this.spawnHaze(false, geo, ringRot);
      }
    }
    const nf = Math.max(1, Math.round((big ? 3 : 1.5) * params.flareRate));
    for (let i = 0; i < nf; i++) {
      this.spawnFlare(
        this.hazes.length && rnd() < 0.6 ? pick(this.hazes).a : null,
        geo,
        ringRot,
      );
    }
  }

  update(
    dt: number,
    totalTime: number,
    env: number,
    audio: AudioSignalFrame,
    geo: StageGeometry,
    ringRot: number,
    params: HalofluxParams,
  ) {
    for (let i = this.pendingBursts.length - 1; i >= 0; i--) {
      this.pendingBursts[i] -= dt;
      if (this.pendingBursts[i] <= 0) {
        this.pendingBursts.splice(i, 1);
        this.spawnFlyBurst(geo, ringRot, params);
      }
    }

    if (this.waveRevision !== audio.revision || !audio.audible || params.audioReact <= 0) {
      this.waveRevision = audio.revision;
      this.waves.length = 0;
    } else {
      for (const wave of this.waves) wave.age += dt;
      while (this.waves.length && this.waves[0].age >= 0.48) {
        this.waves.shift();
      }
      if (audio.isBeat || audio.onset > 0) {
        const hit = Math.max(audio.onset, audio.isDownbeat ? 0.72 : 0.48);
        const strength = clamp(params.audioReact * (0.42 + 0.58 * hit), 0, 1);
        this.waves.push({
          age: 0,
          strength,
          doubleRing: audio.isDownbeat || audio.onset >= 0.62,
        });
      }
    }

    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.c += p.v * dt;
      p.life -= dt;
      if (p.life <= 0) this.pulses.splice(i, 1);
    }

    for (const Lr of this.strandLayers) {
      const rot = ringRot * Lr.rotK + Lr.off;
      for (const w of Lr.wedges) {
        const am = normA((w.i0 + w.n / 2) * Lr.step + rot);
        w.vis = Math.abs(am) < geo.thS + 0.2;
        w.flow += dt * w.dsp * (0.45 + 2.2 * env);
        if (!w.vis) {
          w.len *= 0.98;
          continue;
        }
        let p = 0;
        for (const pl of this.pulses) {
          const f =
            Math.min(1, pl.life / 0.5) *
            Math.min(1, (pl.L - pl.life) / 0.15 + 0.3);
          p += pl.amp * f * Math.exp(-(((am - pl.c) / pl.w) ** 2));
        }
        if (Lr.dyn === "bounce") {
          const idle = w.base * (0.36 + 0.14 * Math.sin(totalTime * 0.9 + w.ph));
          const tgt = Math.min(1, idle + p * 0.75 + w.kick * 0.6);
          w.kick *= Math.exp(-dt * 2.4);
          w.len += (tgt - w.len) * Math.min(1, (tgt > w.len ? 15 : 2.2) * dt);
        } else {
          const n1 = 0.5 + 0.5 * Math.sin(totalTime * w.f1 + w.ph);
          const n2 = 0.5 + 0.5 * Math.sin(totalTime * w.f2 + w.ph2);
          const idle = w.base * (0.4 + 0.34 * n1 + 0.14 * n2);
          const tgt = Math.min(1.05, (idle + p * 0.7 + w.kick * 0.55) * w.lenS);
          w.kick *= Math.exp(-dt * 1.8);
          w.len += (tgt - w.len) * Math.min(1, (tgt > w.len ? 5 : 1.3) * dt);
        }
      }
    }

    for (let i = this.hazes.length - 1; i >= 0; i--) {
      const h = this.hazes[i];
      h.age += dt;
      h.cur += (h.len - h.cur) * Math.min(1, 9 * dt);
      if (h.age > h.life + 0.6) this.hazes.splice(i, 1);
    }
    if (this.hazes.length < params.hazeCount && rnd() < 0.25) {
      this.spawnHaze(false, geo, ringRot);
    }

    for (let i = this.flares.length - 1; i >= 0; i--) {
      this.flares[i].age += dt;
      if (this.flares[i].age > this.flares[i].life) this.flares.splice(i, 1);
    }
    if (rnd() < 0.06 * params.flareRate) {
      this.spawnFlare(null, geo, ringRot);
    }

    for (const b of this.flyBands) {
      b.life -= dt;
      if (b.life <= 0) {
        b.a = rr(-geo.thS, geo.thS);
        b.w = rr(0.01, 0.05);
        b.life = rr(2, 6);
      }
    }
    const audioLevelBoost = audio.active
      ? (audio.audible ? 0.4 + 0.9 * audio.motion : 0.25)
      : 0.7 + 0.9 * env;
    const k = audioLevelBoost * params.flyerSpeed;
    for (let i = this.flyers.length - 1; i >= 0; i--) {
      const f = this.flyers[i];
      f.r += f.sp * dt * k;
      if (f.r - f.len > geo.RMAX) {
        if (f.burst) this.flyers.splice(i, 1);
        else this.flyers[i] = this.newFlyer(false, geo, ringRot);
      }
    }
  }

  private drawStrands(
    S: CanvasRenderingContext2D,
    Lr: StrandLayer,
    collect: { dash: number[]; tip: number[] } | null,
    totalTime: number,
    audio: AudioSignalFrame,
    geo: StageGeometry,
    ringRot: number,
    params: HalofluxParams,
  ) {
    const { cx, cy, RO, RMAX, thS } = geo;
    const span = RMAX - RO - 20;
    const r0 = RO + 3;
    const rot = ringRot * Lr.rotK + Lr.off;
    const ar = audio.active ? params.audioReact : 0;
    S.lineCap = "butt";

    for (const w of Lr.wedges) {
      if (!w.vis) continue;
      const center = normA((w.i0 + w.n * 0.5) * Lr.step + rot);
      const position = clamp((center + thS) / Math.max(0.01, 2 * thS), 0, 1);
      const bandVal = audio.audible ? audio.bandAt(0.72 * position) : 0;
      const reach =
        audio.audible && Lr === this.strandLayers[2]
          ? 0.24 * ar * bandVal
          : audio.audible && Lr === this.strandLayers[4]
            ? 0.24 * ar * bandVal + 0.16 * ar * audio.bassPunch
            : audio.audible && Lr === this.strandLayers[3]
              ? 0.34 * ar * Math.max(audio.levels.low, audio.bassPunch)
              : 0;
      const le = Math.min(1.15, w.len + reach);
      const L = le * span * Lr.lenK * params.beamLen;
      if (L < 3) continue;
      const a0 = normA(w.i0 * Lr.step + rot);
      const a1 = a0 + w.n * Lr.step;
      if (a1 < -thS - 0.03 || a0 > thS + 0.03) continue;
      const alpha = Math.min(
        1,
        w.lum *
          Lr.lumK *
          (0.3 + 0.7 * Math.min(1, le * 1.8)) *
          params.beamBright *
          (Lr.dyn === "bounce" ? params.beamBounce : 1),
      );
      if (alpha < 0.005) continue;

      const lwW = Lr.lw * w.lwK * params.beamWidth;
      const paths = [new Path2D(), new Path2D(), new Path2D()];
      for (let k = 0; k < w.n; k++) {
        const a = a0 + (k + 0.5) * Lr.step;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const edge = Math.sin((Math.PI * (k + 0.5)) / w.n);
        const b = edge < 0.38 ? 0 : edge < 0.72 ? 1 : 2;
        const pr = w.prof[k];
        const l =
          L *
          pr *
          (0.5 + 0.5 * Math.sqrt(edge)) *
          (0.92 + 0.08 * Math.sin(totalTime * w.pf[k] + w.pp[k]));
        const solid = l * (Lr.solidK + 0.3 * pr * (1 - Lr.solidK));
        paths[b].moveTo(cx + ca * r0, cy + sa * r0);
        paths[b].lineTo(cx + ca * (r0 + solid), cy + sa * (r0 + solid));
        if (!collect) continue;
        const tail = l - solid;
        const da = alpha * EDGE_A[b];
        if (tail > 6) {
          for (let d = 0; d < 2; d++) {
            const ph = (w.flow + w.ds[k] + d * 0.5) % 1;
            const s0 = solid + tail * ph;
            const s1 = Math.min(l, s0 + 3 + tail * 0.22 * (1 - ph * 0.5));
            if (s1 > s0) collect.dash.push(ca, sa, s0, s1, da);
          }
        }
        if ((k + ((totalTime * 12) | 0)) % 4 === 0) {
          collect.tip.push(ca, sa, l, da);
        }
      }
      S.strokeStyle = this.gradients[`s${w.tint}`];
      S.lineWidth = lwW;
      for (let b = 0; b < 3; b++) {
        S.globalAlpha = alpha * EDGE_A[b];
        S.stroke(paths[b]);
      }
      if (w.lum > 0.85 && params.beamGlow > 0) {
        S.globalAlpha = Math.min(1, alpha * 0.06 * params.beamGlow);
        S.lineWidth = lwW * 2.5;
        S.stroke(paths[2]);
      }
    }
  }

  private drawFlyers(
    S: CanvasRenderingContext2D,
    bursts: boolean,
    geo: StageGeometry,
    ringRot: number,
    params: HalofluxParams,
  ) {
    const { cx, cy, RO, thS } = geo;
    const buckets: Record<number, { f: Flyer; a: number }[]> = {};
    for (const f of this.flyers) {
      if (f.burst !== bursts) continue;
      const a = normA(f.a + ringRot);
      if (a < -thS - 0.05 || a > thS + 0.05) continue;
      const key =
        f.tint * 10 + f.lv + (f.lw > 1.15 ? 100 : 0) + (f.burst ? 1000 : 0);
      (buckets[key] || (buckets[key] = [])).push({ f, a });
    }
    for (const keyStr in buckets) {
      const key = Number(keyStr);
      const arr = buckets[key];
      const f0 = arr[0].f;
      S.strokeStyle = f0.tint ? this.gradients.s1 : this.gradients.s0;
      S.globalAlpha = Math.min(
        1,
        FLY_A[f0.lv] * (f0.burst ? params.burstBright : params.flyerBright),
      );
      S.lineWidth = (key % 1000 >= 100 ? 1.5 : 0.8) * params.flyerWidth;
      S.beginPath();
      for (const { f, a } of arr) {
        const r0 = Math.max(RO + 3, f.r - f.len);
        const r1 = f.r;
        if (r1 <= r0) continue;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        S.moveTo(cx + ca * r0, cy + sa * r0);
        S.lineTo(cx + ca * r1, cy + sa * r1);
      }
      S.stroke();
    }
    S.globalAlpha = 1;
  }

  drawLanes(S: CanvasRenderingContext2D, geo: StageGeometry) {
    if (this.laneC) S.drawImage(this.laneC, 0, 0, geo.W, geo.H);
  }

  drawFar(
    F: CanvasRenderingContext2D,
    totalTime: number,
    audio: AudioSignalFrame,
    geo: StageGeometry,
    ringRot: number,
    params: HalofluxParams,
  ) {
    const { cx, cy, RO, RMAX } = geo;
    const span = RMAX - RO - 20;
    const r0 = RO + 3;
    for (const h of this.hazes) {
      const e = hazeEnv(h);
      if (e <= 0.01) continue;
      if (h.seed === undefined) h.seed = rnd() * 1000;
      const L = h.cur * span;
      radialLines(
        F,
        cx,
        cy,
        h.a + ringRot - h.w / 2,
        h.a + ringRot + h.w / 2,
        OSTEP * 0.55,
        r0,
        L,
        h.seed,
        0.45,
      );
      F.strokeStyle =
        this.gradients[`s${h.tint === 1 ? 0 : h.tint === 2 ? 2 : 1}`];
      F.globalAlpha = Math.min(1, h.alpha * e * 0.05 * params.hazeBright);
      F.lineWidth = 2.2;
      F.stroke();
      F.globalAlpha = Math.min(1, h.alpha * e * 0.6 * params.hazeBright);
      F.lineWidth = 0.55;
      F.stroke();
    }
    if (this.strandLayers.length >= 2) {
      this.drawStrands(F, this.strandLayers[0], null, totalTime, audio, geo, ringRot, params);
      this.drawStrands(F, this.strandLayers[1], null, totalTime, audio, geo, ringRot, params);
    }
    this.drawFlyers(F, false, geo, ringRot, params);
    F.globalAlpha = 1;
  }

  drawNear(
    S: CanvasRenderingContext2D,
    totalTime: number,
    audio: AudioSignalFrame,
    geo: StageGeometry,
    ringRot: number,
    camZ: number,
    params: HalofluxParams,
  ) {
    if (this.strandLayers.length < 5) return;
    const { cx, cy, RO, RMAX, thS, R } = geo;
    const r0 = RO + 3;
    const col = { dash: [] as number[], tip: [] as number[] };

    this.drawStrands(S, this.strandLayers[2], col, totalTime, audio, geo, ringRot, params);
    this.drawStrands(S, this.strandLayers[4], col, totalTime, audio, geo, ringRot, params);
    this.drawStrands(S, this.strandLayers[3], null, totalTime, audio, geo, ringRot, params);

    S.strokeStyle = "#fff";
    S.lineWidth = 1.05;
    for (const lv of [0.35, 0.65, 1]) {
      S.globalAlpha = Math.min(1, lv * params.dashBright);
      S.beginPath();
      const dp = col.dash;
      for (let i = 0; i < dp.length; i += 5) {
        const a = dp[i + 4];
        if (a > lv || a <= lv - 0.35) continue;
        S.moveTo(cx + dp[i] * (r0 + dp[i + 2]), cy + dp[i + 1] * (r0 + dp[i + 2]));
        S.lineTo(cx + dp[i] * (r0 + dp[i + 3]), cy + dp[i + 1] * (r0 + dp[i + 3]));
      }
      S.stroke();
    }

    S.fillStyle = "#fff";
    for (let i = 0; i < col.tip.length; i += 4) {
      S.globalAlpha = Math.min(1, col.tip[i + 3] * 1.2);
      const r = r0 + col.tip[i + 2];
      S.fillRect(cx + col.tip[i] * r - 0.8, cy + col.tip[i + 1] * r - 0.8, 1.6, 1.6);
    }

    this.drawFlyers(S, true, geo, ringRot, params);

    S.strokeStyle = this.gradients.s0;
    for (const f of this.flares) {
      if (f.seed === undefined) f.seed = rnd() * 1000;
      const t = f.age / f.life;
      const e =
        (t < 0.15 ? t / 0.15 : Math.pow(1 - (t - 0.15) / 0.85, 2)) * f.alpha;
      const L = f.len * (0.6 + 0.4 * easeO(Math.min(1, t * 3)));
      radialLines(
        S,
        cx,
        cy,
        f.a + ringRot - f.w / 2,
        f.a + ringRot + f.w / 2,
        OSTEP * 0.45,
        r0,
        L,
        f.seed,
        0.4,
      );
      S.globalAlpha = Math.min(1, e * 0.06 * params.flareBright);
      S.lineWidth = 2.6;
      S.stroke();
      S.globalAlpha = Math.min(1, e * params.flareBright);
      S.lineWidth = 0.8;
      S.stroke();
    }

    if (audio.active) {
      this.drawWaves(S, cx, cy, RO, thS, Math.min(R * 0.34, (RMAX - RO) * 0.64), camZ);
    }
    S.globalAlpha = 1;
  }

  private drawWaves(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    span: number,
    room: number,
    zoom: number,
  ) {
    if (!this.waves.length || room <= 0) return;
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    const tintCol =
      this.activeAccentRgb && this.activeCoverTint > 0
        ? mixRgb([240, 241, 243], this.activeAccentRgb, this.activeCoverTint * 0.75)
        : null;
    ctx.strokeStyle = tintCol
      ? `rgb(${tintCol[0]},${tintCol[1]},${tintCol[2]})`
      : "#f0f1f3";
    ctx.lineWidth = 1.1 / zoom;
    for (const { age, strength, doubleRing } of this.waves) {
      const t = age / 0.48;
      const r = radius + 3 + room * (1 - (1 - t) ** 1.6);
      ctx.globalAlpha = strength * (1 - t) ** 0.7;
      ctx.beginPath();
      ctx.arc(x, y, r, -span, span);
      ctx.stroke();

      if (doubleRing && t > 0.08) {
        const t2 = (t - 0.08) / 0.92;
        const r2 = radius + 3 + room * 0.72 * (1 - (1 - t2) ** 1.6);
        ctx.globalAlpha = strength * 0.55 * (1 - t2) ** 0.85;
        ctx.beginPath();
        ctx.arc(x, y, r2, -span, span);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  dispose() {
    this.laneC = null;
    this.strandLayers = [];
    this.wedges = [];
    this.hazes = [];
    this.flares = [];
    this.pulses = [];
    this.flyers = [];
    this.pendingBursts = [];
    this.waves = [];
    this.gradients = {};
  }
}
