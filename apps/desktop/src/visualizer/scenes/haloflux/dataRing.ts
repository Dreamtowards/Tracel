import type { AudioSignalFrame } from "../../types";
import type { CameraRig } from "./cameraRig";
import {
  clamp,
  easeIO,
  easeOX,
  FONT_MONO,
  gauss,
  hash,
  normA,
  pick,
  rnd,
  rr,
  TAU,
  type StageGeometry,
} from "./math";
import type { HalofluxParams } from "./params";

type RingSlot = {
  a: number;
  da: number;
  hpx: number;
  c: HTMLCanvasElement | null;
  flash: number;
};

type RGB = readonly [number, number, number];

const RING_SC = 2.4;
const TINTS: readonly RGB[] = [
  [232, 234, 240],
  [232, 234, 240],
  [232, 234, 240],
  [232, 234, 240],
  [232, 234, 240],
  [232, 234, 240],
  [196, 184, 246],
  [196, 184, 246],
  [168, 222, 214],
  [206, 212, 150],
];
const HEAD = [
  "SPECTRUM/02", "FFT 2048", "LOOPBACK 07", "BAND M04", "CHECK", "FLUX",
  "WINDOW 37", "SIGNAL 09", "BUFFER A", "HARMONIC", "STEP 1284", "PHASE 64",
  "PROJECT", "TRACK", "RMS / PEAK", "WASAPI", "QUEUE", "TRACE",
  "GAIN.(4)", "FREQ.3", "VALIDATE", "SCENE 12",
];
const KEYS = [
  "dt", "fft", "hz", "db", "rms", "flux", "gain", "peak", "low", "mid", "high", "band", "rate", "sync",
];
const CODE_T = [
  "load()", "fft(w)", "hann(x)", "rms.val", "solve()", "peak db", "band u", "assert",
  "flux", "stream", "loop", "ok", "PASS", "ref#12", "diff", "hz<16k", "u*", "->", "==", "dt/2",
  "emit", "push", "read", "fig3", "eq4",
];

const rgba = (t: RGB, a: number) => `rgba(${t[0]},${t[1]},${t[2]},${a})`;
const fmtNum = () => {
  const k = rnd();
  return k < 0.3
    ? rr(0, 1).toFixed(3)
    : k < 0.55
      ? `${rr(1, 9).toFixed(1)}e-${2 + ((rnd() * 5) | 0)}`
      : k < 0.8
        ? String((rnd() * 9999) | 0)
        : rr(0, 100).toFixed(1);
};

function glyphStrips(
  x: number,
  x1: number,
  y0: number,
  y1: number,
  pitch: number,
  opt: { tint: RGB; ragged?: boolean; colGap?: boolean; solid?: boolean; th: number },
  ctx: CanvasRenderingContext2D,
) {
  const tint = opt.tint;
  for (let lx = x; lx < x1 - 1; lx += pitch) {
    if (opt.colGap && rnd() < 0.18) {
      lx += pitch * 0.8;
      continue;
    }
    const len = (y1 - y0) * (opt.ragged ? rr(0.35, 1) : rr(0.85, 1));
    const start = opt.ragged && rnd() < 0.3 ? y0 + rr(0, (y1 - y0) * 0.3) : y0;
    let y = start;
    const lb = rr(0.55, 1);
    while (y < Math.min(y1, start + len)) {
      const cl = opt.solid ? rr(2, 6) : rr(0.9, 2.2);
      if (rnd() < 0.9) {
        ctx.fillStyle = rgba(tint, lb * rr(0.6, 1));
        ctx.fillRect(lx, y, opt.th, Math.min(cl, y1 - y));
      }
      y += cl + (rnd() < 0.12 ? rr(1.5, 3) : rr(0.5, 0.9));
    }
  }
}

function blockHeader(
  c: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  y: number,
  t: RGB,
) {
  c.font = `700 4.3px ${FONT_MONO}`;
  c.fillStyle = rgba(t, 0.95);
  c.fillText(pick(HEAD), x0, y);
  c.fillStyle = rgba(t, 0.55);
  c.fillText(String((rnd() * 99) | 0).padStart(2, "0"), x1 - 6, y);
  c.fillStyle = rgba(t, 0.3);
  c.fillRect(x0, y + 5.6, x1 - x0, 0.45);
  return y + 7.5;
}

type BlockFn = (
  c: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  t: RGB,
) => void;

const BLOCKS: Record<string, BlockFn> = {
  code(c, x0, x1, y0, y1, t) {
    let y = blockHeader(c, x0, x1, y0, t);
    c.font = `500 3.5px ${FONT_MONO}`;
    let n = 1 + ((rnd() * 40) | 0);
    while (y < y1 - 3.5) {
      c.fillStyle = rgba(t, 0.3);
      c.fillText(String(n++).padStart(3, "0"), x0, y);
      let xx = x0 + 9;
      const words = 1 + ((rnd() * 4) | 0);
      for (let i = 0; i < words && xx < x1 - 4; i++) {
        const w = pick(CODE_T);
        c.fillStyle = rgba(t, rnd() < 0.25 ? 1 : rr(0.5, 0.8));
        c.fillText(w, xx, y);
        xx += w.length * 2.15 + 2;
      }
      y += 4.6;
    }
  },
  kv(c, x0, x1, y0, y1, t) {
    let y = y1 - y0 > 18 ? blockHeader(c, x0, x1, y0, t) : y0 + 1;
    c.font = `500 3.6px ${FONT_MONO}`;
    while (y < y1 - 4) {
      c.fillStyle = rgba(t, 0.5);
      c.fillText(pick(KEYS), x0, y);
      const v = fmtNum();
      c.fillStyle = rgba(t, 0.95);
      c.textAlign = "right";
      c.fillText(v, x1, y);
      c.textAlign = "left";
      const bx = x0 + 14;
      const bw = Math.max(0, x1 - x0 - 14 - v.length * 2.2 - 4);
      c.fillStyle = rgba(t, 0.15);
      c.fillRect(bx, y + 1.2, bw, 1.2);
      c.fillStyle = rgba(t, 0.7);
      c.fillRect(bx, y + 1.2, bw * rnd(), 1.2);
      y += 5.2;
    }
  },
  spark(c, x0, x1, y0, y1, t) {
    const y = blockHeader(c, x0, x1, y0, t);
    const top = y + 1;
    const bot = y1 - 2;
    const n = 40;
    c.fillStyle = rgba(t, 0.18);
    c.fillRect(x0, bot, x1 - x0, 0.4);
    c.fillRect(x0, (top + bot) / 2, x1 - x0, 0.25);
    c.strokeStyle = rgba(t, 0.95);
    c.lineWidth = 0.55;
    c.beginPath();
    let v = rnd();
    let lx = 0;
    let ly = 0;
    for (let i = 0; i <= n; i++) {
      v = clamp(v + gauss() * 0.22, 0, 1);
      lx = x0 + ((x1 - x0) * i) / n;
      ly = bot - v * (bot - top);
      if (i) c.lineTo(lx, ly);
      else c.moveTo(lx, ly);
    }
    c.stroke();
    c.fillStyle = "#fff";
    c.fillRect(lx - 0.9, ly - 0.9, 1.8, 1.8);
  },
  bars(c, x0, x1, y0, y1, t) {
    const y = blockHeader(c, x0, x1, y0, t);
    const n = 6 + ((rnd() * 10) | 0);
    const bh = (y1 - y - 1) / n;
    c.font = `500 3px ${FONT_MONO}`;
    for (let i = 0; i < n; i++) {
      const v = rr(0.1, 1);
      const yy = y + i * bh;
      c.fillStyle = rgba(t, 0.35);
      c.fillText(String(i).padStart(2, "0"), x0, yy);
      c.fillStyle = rgba(t, v > 0.85 ? 1 : 0.65);
      c.fillRect(x0 + 7, yy + 0.4, (x1 - x0 - 7) * v, Math.max(0.8, bh - 1.2));
    }
  },
  prog(c, x0, x1, y0, y1, t) {
    let y = y1 - y0 > 18 ? blockHeader(c, x0, x1, y0, t) : y0 + 1;
    c.font = `500 3.4px ${FONT_MONO}`;
    while (y < y1 - 5) {
      const p = rnd();
      c.fillStyle = rgba(t, 0.55);
      c.fillText(pick(["read", "build", "fft", "qa", "sync", "diff"]), x0, y);
      c.fillStyle = rgba(t, 0.9);
      c.textAlign = "right";
      c.fillText(`${(p * 100) | 0}%`, x1, y);
      c.textAlign = "left";
      const bx = x0 + 15;
      const bw = x1 - x0 - 26;
      const segs = 12;
      for (let i = 0; i < segs; i++) {
        c.fillStyle = rgba(t, i / segs < p ? 0.85 : 0.14);
        c.fillRect(bx + (i * bw) / segs, y + 0.6, bw / segs - 0.6, 2);
      }
      y += 5.4;
    }
  },
  grid(c, x0, x1, y0, y1, t) {
    const y = y1 - y0 > 20 ? blockHeader(c, x0, x1, y0, t) : y0 + 1;
    const p = rr(2.4, 3.2);
    for (let yy = y; yy < y1 - p + 0.5; yy += p) {
      for (let xx = x0; xx < x1 - p + 0.5; xx += p) {
        const v = rnd();
        c.fillStyle =
          v > 0.93 ? "rgba(240,166,198,.95)" : rgba(t, 0.08 + v * v * 0.8);
        c.fillRect(xx, yy, p - 0.6, p - 0.6);
      }
    }
  },
  gauge(c, x0, x1, y0, y1, t) {
    const r = Math.min((y1 - y0) / 2 - 1.5, 9);
    const gx = x0 + r + 1;
    const gy = (y0 + y1) / 2;
    const v = rnd();
    c.lineWidth = 1.2;
    c.strokeStyle = rgba(t, 0.15);
    c.beginPath();
    c.arc(gx, gy, r, 0, TAU);
    c.stroke();
    c.strokeStyle = rgba(t, 0.95);
    c.beginPath();
    c.arc(gx, gy, r, -Math.PI / 2, -Math.PI / 2 + TAU * v);
    c.stroke();
    c.font = `700 ${Math.max(3.2, r * 0.55)}px ${FONT_MONO}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = rgba(t, 1);
    c.fillText(`${(v * 100) | 0}`, gx, gy);
    c.textAlign = "left";
    c.textBaseline = "top";
    if (x1 - (gx + r) > 20) BLOCKS.kv(c, gx + r + 4, x1, y0, y1, t);
  },
  wave(c, x0, x1, y0, y1, t) {
    const y = blockHeader(c, x0, x1, y0, t);
    const mid = (y + y1) / 2;
    const amp = (y1 - y) * 0.38;
    const f1 = rr(0.15, 0.4);
    const f2 = rr(0.5, 1.2);
    const ph = rnd() * 6;
    ([
      [0.95, 1],
      [0.4, -0.6],
    ] as const).forEach(([a, k]) => {
      c.strokeStyle = rgba(t, a);
      c.lineWidth = 0.5;
      c.beginPath();
      for (let xx = x0; xx <= x1; xx += 0.8) {
        const yy =
          mid + amp * k * (Math.sin(xx * f1 + ph) * 0.7 + Math.sin(xx * f2) * 0.3);
        if (xx === x0) c.moveTo(xx, yy);
        else c.lineTo(xx, yy);
      }
      c.stroke();
    });
  },
  para(c, x0, x1, y0, y1, t) {
    glyphStrips(x0, x1, y0, y1, rr(2.6, 3.4), { tint: t, ragged: true, th: 1.3 }, c);
  },
  cols(c, x0, x1, y0, y1, t) {
    glyphStrips(x0, x1, y0, y1, rr(3.6, 4.6), { tint: t, colGap: true, th: 1.5 }, c);
  },
  barcode(c, x0, x1, y0, y1, t) {
    glyphStrips(x0, x1, y0, y1, rr(3.2, 4.2), { tint: t, solid: true, th: 1.8 }, c);
  },
  matrix(c, x0, x1, y0, y1, t) {
    const p = rr(2.1, 2.6);
    const dens = rr(0.35, 0.65);
    for (let yy = y0; yy < y1 - 1; yy += p) {
      for (let xx = x0; xx < x1; xx += p) {
        if (rnd() < dens) {
          c.fillStyle = rgba(t, rr(0.5, 1));
          c.fillRect(xx, yy, 1.4, 1.4);
        }
      }
    }
  },
};

const BLOCK_W: readonly [string, number][] = [
  ["code", 16], ["kv", 11], ["spark", 9], ["bars", 8], ["prog", 7], ["grid", 7],
  ["gauge", 3], ["wave", 4], ["para", 12], ["cols", 7], ["barcode", 6], ["matrix", 8],
];
const NEEDS_H: Record<string, number> = {
  code: 18, spark: 18, bars: 20, wave: 18, gauge: 16,
};

function pickBlock(h: number): string {
  for (let tries = 0; tries < 8; tries++) {
    let r = rnd() * 100;
    let name = "para";
    for (const [n, w] of BLOCK_W) {
      r -= w;
      if (r <= 0) {
        name = n;
        break;
      }
    }
    if (!NEEDS_H[name] || h >= NEEDS_H[name]) return name;
  }
  return pick(["para", "kv", "matrix", "barcode"]);
}

export class DataRingLayer {
  private slots: RingSlot[] = [];
  ringRot = 0;
  private ringVelTarget = 0;
  private ringVel = 0;
  private elapsed = 0;
  private lastImpulseAt = -Infinity;
  private rot = {
    from: 0,
    to: 0,
    t: 1,
    dur: 1,
    hold: 0,
    ease: easeIO,
  };

  build(geo: StageGeometry) {
    this.slots = [];
    const band = geo.RO - geo.R;
    const mid = geo.R + band * 0.42;
    let a = 0;
    while (a < TAU - 0.03) {
      const hpx = rr(16, 62);
      const da = hpx / mid;
      const gap = rr(3, 9) / mid;
      this.slots.push({ a: a + da / 2, da, hpx, c: null, flash: 0 });
      a += da + gap;
    }
    this.ringVelTarget = 0;
    this.ringVel = 0;
    this.elapsed = 0;
    this.lastImpulseAt = -Infinity;
    Object.assign(this.rot, { from: 0, to: 0, t: 1, dur: 1, hold: 0 });
  }

  invalidateSlots() {
    this.slots.forEach((s) => {
      s.c = null;
    });
  }

  triggerMove(
    params: HalofluxParams,
    bpm: number | null = null,
    audioMode = false,
  ) {
    if (this.rot.t < this.rot.dur || this.rot.hold > 0) return;
    const beatScale = bpm ? clamp(120 / bpm, 0.7, 1.4) : 1;
    const r = rnd();
    let d: number;
    let dur: number;
    let ease: (t: number) => number;
    if (r < 0.22) {
      d = rr(1.1, 2.1);
      dur = rr(0.7, 1.05) * beatScale;
      ease = easeIO;
    } else if (r < 0.64) {
      d = rr(0.14, 0.48);
      dur = rr(0.18, 0.38) * beatScale;
      ease = easeOX;
    } else {
      d = rr(0.05, 0.18);
      dur = rr(0.3, 0.6) * beatScale;
      ease = easeIO;
    }
    if (rnd() < 0.08) d = -d * 0.5;
    d *= audioMode
      ? Math.sqrt(Math.max(0.1, params.ringSpeed)) *
        Math.max(0.2, params.ringAudioDrive)
      : params.ringSpeed;
    if (audioMode) {
      d = clamp(d, -0.75, 0.95);
    }
    const baseHold = rr(0.04, 0.4) * params.ringPause * beatScale;
    Object.assign(this.rot, {
      from: this.ringRot,
      to: this.ringRot + d,
      t: 0,
      dur,
      ease,
      hold: audioMode ? Math.max(0.55, baseHold) : baseHold,
    });
  }

  onDemoBeat(params: HalofluxParams) {
    this.triggerMove(params, 124, false);
    if (this.slots.length === 0) return;
    for (let i = 0; i < Math.round(6 * params.dataFlicker); i++) {
      pick(this.slots).c = null;
    }
    for (let i = 0; i < Math.round(2 * params.dataFlicker); i++) {
      pick(this.slots).flash = rr(0.35, 0.7);
    }
  }

  onAudioOnset(
    onset: number,
    params: HalofluxParams,
    isDownbeat = false,
    bpm: number | null = null,
  ) {
    const drive = params.ringAudioDrive;
    if (
      drive > 0 &&
      (isDownbeat || onset > 0.28) &&
      this.elapsed - this.lastImpulseAt >= 0.38
    ) {
      const sign = !isDownbeat && rnd() < 0.14 ? -0.6 : 1;
      const speedScale = Math.sqrt(Math.max(0.1, params.ringSpeed));
      const impulse =
        sign *
        rr(0.08, 0.2) *
        speedScale *
        drive *
        (isDownbeat ? 1.3 : 1);
      this.ringVelTarget = clamp(this.ringVelTarget + impulse, -0.42, 0.42);
      this.lastImpulseAt = this.elapsed;
    }
    if (isDownbeat || onset > 0.65) {
      this.triggerMove(params, bpm, true);
    }
    if (this.slots.length === 0) return;
    const flickers = Math.round(4 * Math.max(0.3, onset) * params.dataFlicker);
    for (let i = 0; i < flickers; i++) {
      pick(this.slots).c = null;
    }
    if (isDownbeat || onset > 0.45) {
      for (let i = 0; i < Math.max(1, Math.round(2 * params.dataFlicker)); i++) {
        pick(this.slots).flash = rr(0.35, 0.8);
      }
    }
  }

  flashSlotAt(ang: number) {
    let best: RingSlot | null = null;
    let bd = 9;
    for (const s of this.slots) {
      const d = Math.abs(normA(s.a + this.ringRot - ang));
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    if (best && bd < 0.08) best.flash = Math.max(best.flash, 0.8);
  }

  update(dtRaw: number, audio: AudioSignalFrame, params: HalofluxParams) {
    const dt = Number.isFinite(dtRaw) && dtRaw > 0 ? dtRaw : 0;
    this.elapsed += dt;

    const speedScale = Math.sqrt(Math.max(0.1, params.ringSpeed));
    const drift = audio.active
      ? audio.audible
        ? Math.min(
            0.14,
            (0.02 + 0.065 * audio.loudness + 0.035 * audio.levels.mid) *
              speedScale *
              params.ringAudioDrive,
          )
        : 0.012
      : 0.02;

    this.ringVelTarget *= Math.exp(-dt * 3.6);
    this.ringVel += (this.ringVelTarget - this.ringVel) * (1 - Math.exp(-dt * 8));

    if (this.rot.t < this.rot.dur) {
      const prevStep = this.rot.ease(Math.min(1, this.rot.t / this.rot.dur));
      this.rot.t += dt;
      const nextStep = this.rot.ease(Math.min(1, this.rot.t / this.rot.dur));
      const deltaRot = (this.rot.to - this.rot.from) * (nextStep - prevStep);
      this.ringRot += deltaRot + (drift * 0.25 + this.ringVel * 0.4) * dt;
    } else {
      this.rot.hold -= dt;
      this.ringRot += (drift + this.ringVel) * dt;
    }
  }

  private rimW(geo: StageGeometry, params: HalofluxParams) {
    return Math.max(3, (geo.RO - geo.R) * 0.065 * params.rimWidth);
  }

  private renderSlot(s: RingSlot, geo: StageGeometry, params: HalofluxParams) {
    const band = geo.RO - geo.R;
    const h = s.hpx;
    const c = document.createElement("canvas");
    c.width = Math.ceil(band * RING_SC);
    c.height = Math.ceil((h + 2) * RING_SC);
    const x = c.getContext("2d");
    if (!x) return;
    x.scale(RING_SC, RING_SC);
    x.textBaseline = "top";
    const RB = this.rimW(geo, params);
    const dz0 = RB + 6;
    const dz1 = band * 0.72;
    const oz0 = band * 0.78;
    const oz1 = band - RB - 5;
    const split = rnd() < 0.45 && dz1 - dz0 > 60;
    const blocks: [number, number][] = [];
    if (split) {
      const m = dz0 + (dz1 - dz0) * rr(0.42, 0.6);
      blocks.push([dz0, m], [m + rr(4, 8), dz1]);
    } else {
      blocks.push([dz0, dz1 - rr(0, 18)]);
    }
    for (const [b0, b1] of blocks) {
      const tint = pick(TINTS);
      const y0 = 1 + rr(0, 2);
      const y1 = h + 1 - rr(0, 2);
      x.save();
      x.beginPath();
      x.rect(b0, y0 - 0.5, b1 - b0, y1 - y0 + 1);
      x.clip();
      BLOCKS[pickBlock(y1 - y0)](x, b0, b1, y0, y1, tint);
      x.restore();
    }
    const pitch = rr(8, 12);
    x.font = `600 3.1px ${FONT_MONO}`;
    for (let yy = rr(1, pitch); yy < h - 2; yy += pitch) {
      if (rnd() < 0.15) continue;
      let xx = oz0 + rr(0, 3);
      if (rnd() < 0.45) {
        x.fillStyle = `rgba(225,228,236,${rr(0.55, 0.95)})`;
        x.fillText(String((rnd() * 999) | 0).padStart(3, "0"), xx, yy - 1);
        xx += 9;
      }
      const n = 1 + ((rnd() * 3) | 0);
      for (let i = 0; i < n && xx < oz1; i++) {
        x.fillStyle = `rgba(225,228,236,${rr(0.5, 0.95)})`;
        x.fillRect(xx, yy, rr(1.2, 2.4), 1.2);
        xx += rr(2.4, 3.6);
      }
    }
    if (rnd() < 0.45) {
      x.fillStyle = "rgba(220,224,232,.7)";
      for (let xx = dz0; xx < oz1; xx += rr(2.4, 4.5)) {
        if (rnd() < 0.8) x.fillRect(xx, h + 0.4, 1.1, 1.1);
      }
    }
    s.c = c;
  }

  draw(
    S: CanvasRenderingContext2D,
    dt: number,
    audio: AudioSignalFrame,
    geo: StageGeometry,
    camera: CameraRig,
    params: HalofluxParams,
  ) {
    const { W, H, cx, cy, R, RO, thV } = geo;
    const band = RO - R;
    S.globalCompositeOperation = "source-over";
    S.save();
    S.translate(cx, cy);
    S.beginPath();
    S.arc(0, 0, RO, 0, TAU);
    S.arc(0, 0, R, 0, TAU, true);
    S.fillStyle = "#040506";
    S.fill("evenodd");

    let regen = 1;
    for (const s of this.slots) {
      const A = s.a + this.ringRot;
      if (s.flash > 0) s.flash = Math.max(0, s.flash - dt * 2.2);
      const mid = R + band * 0.42;
      const sp = camera.toScreen(cx + Math.cos(A) * mid, cy + Math.sin(A) * mid);
      if (sp.x < -140 || sp.x > W + 140 || sp.y < -140 || sp.y > H + 140) {
        continue;
      }
      if (!s.c || (regen > 0 && rnd() < 0.02)) {
        this.renderSlot(s, geo, params);
        regen--;
      }
      if (!s.c) continue;
      S.save();
      S.rotate(A);
      const hh = s.hpx + 2;
      S.drawImage(s.c, R, -hh / 2, band, hh);
      if (s.flash > 0.02) {
        S.globalCompositeOperation = "lighter";
        S.globalAlpha = s.flash;
        S.drawImage(s.c, R, -hh / 2, band, hh);
        S.globalAlpha = 1;
        S.globalCompositeOperation = "source-over";
      }
      S.restore();
    }

    const tick = (
      step: number,
      fn: (ca: number, sa: number, n: number) => void,
    ) => {
      const n0 = Math.floor((-thV - 0.05 - this.ringRot) / step);
      const n1 = Math.ceil((thV + 0.05 - this.ringRot) / step);
      for (let n = n0; n <= n1; n++) {
        const a = n * step + this.ringRot;
        fn(Math.cos(a), Math.sin(a), n);
      }
    };

    const RB = this.rimW(geo, params);
    const kR = audio.audible ? params.audioReact : 0;
    const rimStep = (0.14 / Math.max(0.1, params.rimDensity) * Math.PI) / 180;
    S.beginPath();
    tick(rimStep, (ca, sa, n) => {
      const m = ((n % 6) + 6) % 6;
      const shapeI = m === 0 ? 1 : 0.5 + 0.35 * hash(n);
      const shapeO = m === 0 ? 1 : 0.5 + 0.35 * hash(n + 77);
      const position = clamp(
        (n * rimStep + this.ringRot + thV) / Math.max(0.01, 2 * thV),
        0,
        1,
      );
      const tickReach = Math.min(band * 0.23, RB * 2.8);
      const li = audio.active
        ? tickReach * shapeI * Math.min(1, kR * audio.bandAt(0.05 + 0.58 * position))
        : RB * shapeI;
      const lo = audio.active
        ? tickReach *
          shapeO *
          Math.min(1, kR * audio.bandAt(0.32 + 0.68 * (1 - position)))
        : RB * shapeO;
      if (li > 0.6) {
        const ri0 = R + 1.5;
        S.moveTo(ca * ri0, sa * ri0);
        S.lineTo(ca * (ri0 + li), sa * (ri0 + li));
      }
      if (lo > 0.6) {
        const ro0 = RO - 1.5;
        S.moveTo(ca * ro0, sa * ro0);
        S.lineTo(ca * (ro0 - lo), sa * (ro0 - lo));
      }
    });
    S.strokeStyle = `rgba(240,242,248,${Math.min(1, 0.88 * params.rimBright)})`;
    S.lineWidth = 0.55;
    S.stroke();

    const arc = (r: number, lw: number, a: number) => {
      S.strokeStyle = `rgba(232,235,242,${a})`;
      S.lineWidth = lw;
      S.beginPath();
      S.arc(0, 0, r, -thV, thV);
      S.stroke();
    };
    const rimGlowAlpha =
      0.1 +
      (audio.audible || !audio.active
        ? 0.2 * audio.bassPunch * params.audioReact
        : 0);
    const rimGlowWidth =
      3.5 +
      (audio.audible || !audio.active ? 1.5 * audio.bassPunch : 0);
    arc(R, 1.5, 1);
    arc(R + RB + 3, 0.6, 0.6);
    arc(RO - RB - 3, 0.6, 0.55);
    S.globalCompositeOperation = "lighter";
    arc(RO, rimGlowWidth, Math.min(0.65, rimGlowAlpha));
    S.globalCompositeOperation = "source-over";
    arc(RO, 1.3, 0.95);

    S.beginPath();
    tick((1 * Math.PI) / 180, (ca, sa) => {
      S.moveTo(ca * (R - 2), sa * (R - 2));
      S.lineTo(ca * (R - 5), sa * (R - 5));
    });
    tick((0.25 * Math.PI) / 180, (ca, sa, n) => {
      const m = ((n % 20) + 20) % 20;
      const L = m === 0 ? 9 : m % 5 === 0 ? 5 : 2.5;
      S.moveTo(ca * (RO + 2), sa * (RO + 2));
      S.lineTo(ca * (RO + 2 + L), sa * (RO + 2 + L));
    });
    S.strokeStyle = "rgba(230,233,240,.5)";
    S.lineWidth = 0.6;
    S.stroke();
    S.restore();
  }

  dispose() {
    this.slots = [];
  }
}
