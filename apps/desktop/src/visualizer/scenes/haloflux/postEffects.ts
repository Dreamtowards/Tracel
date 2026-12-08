import {
  createSurface,
  rnd,
  rr,
  TAU,
  type OffscreenSurface,
  type StageGeometry,
} from "./math";
import type { HalofluxParams } from "./params";

type Bokeh = {
  x: number;
  y: number;
  r: number;
  a: number;
  vx: number;
  vy: number;
  st: number;
  ph: number;
};

export const GLOW_SCALE = 3;
export const FAR_SCALE = 0.5;

function makeBokehSprite(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d");
  if (!x) return c;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,.9)");
  g.addColorStop(0.5, "rgba(235,232,255,.5)");
  g.addColorStop(0.82, "rgba(220,215,255,.22)");
  g.addColorStop(0.93, "rgba(225,220,255,.32)");
  g.addColorStop(1, "rgba(220,215,255,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return c;
}

export class PostEffectsLayer {
  farC: OffscreenSurface | null = null;
  glowC: OffscreenSurface | null = null;
  private bokehs: Bokeh[] = [];
  private bokehSpr: HTMLCanvasElement | null = null;

  resize(geo: StageGeometry) {
    this.farC = createSurface(geo.W, geo.H, FAR_SCALE);
    this.glowC = createSurface(geo.W, geo.H, 1 / GLOW_SCALE);
  }

  private newBokeh(geo: StageGeometry): Bokeh {
    const big = rnd() < 0.3;
    return {
      x: rr(-0.1, 1.1) * geo.W,
      y: rr(-0.1, 1.1) * geo.H,
      r: big ? rr(24, 64) : rr(5, 22),
      a: big ? rr(0.025, 0.07) : rr(0.05, 0.16),
      vx: rr(-10, 10),
      vy: rr(-6, 6),
      st: rnd() < 0.3 ? rr(2, 5) : 1,
      ph: rnd() * TAU,
    };
  }

  drawRingShadow(
    S: CanvasRenderingContext2D,
    geo: StageGeometry,
    params: HalofluxParams,
  ) {
    if (params.ringShadow <= 0) return;
    const { cx, cy, R } = geo;
    const sg = S.createRadialGradient(cx, cy, Math.max(1, R - 110), cx, cy, R);
    sg.addColorStop(0, "rgba(4,5,6,0)");
    sg.addColorStop(1, `rgba(4,5,6,${Math.min(1, 0.8 * params.ringShadow)})`);
    S.globalCompositeOperation = "source-over";
    S.globalAlpha = 1;
    S.fillStyle = sg;
    S.beginPath();
    S.arc(cx, cy, R, 0, TAU);
    S.arc(cx, cy, Math.max(1, R - 110), 0, TAU, true);
    S.fill("evenodd");
  }

  drawAtmosphere(
    S: CanvasRenderingContext2D,
    geo: StageGeometry,
    params: HalofluxParams,
  ) {
    if (params.atmos <= 0) return;
    const { cx, cy, RO, RMAX } = geo;
    const ag = S.createRadialGradient(cx, cy, RO, cx, cy, RO + (RMAX - RO) * 0.7);
    ag.addColorStop(0, `rgba(190,180,240,${Math.min(1, 0.07 * params.atmos)})`);
    ag.addColorStop(0.4, `rgba(150,145,210,${Math.min(1, 0.028 * params.atmos)})`);
    ag.addColorStop(1, "rgba(0,0,0,0)");
    S.globalAlpha = 1;
    S.fillStyle = ag;
    S.beginPath();
    S.arc(cx, cy, RMAX, 0, TAU);
    S.arc(cx, cy, RO, 0, TAU, true);
    S.fill("evenodd");
  }

  drawGlowAndPost(
    S: CanvasRenderingContext2D,
    dt: number,
    totalTime: number,
    env: number,
    geo: StageGeometry,
    cam: { x: number; y: number; z: number },
    hasFilter: boolean,
    params: HalofluxParams,
  ) {
    const { W, H, DPR } = geo;
    if (this.glowC) {
      S.setTransform(DPR, 0, 0, DPR, 0, 0);
      S.globalCompositeOperation = "lighter";
      if (hasFilter) S.filter = "blur(6px)";
      S.globalAlpha = Math.min(1, 0.9 * params.glow);
      S.drawImage(
        this.glowC,
        0,
        0,
        this.glowC.width * GLOW_SCALE,
        this.glowC.height * GLOW_SCALE,
      );
      if (hasFilter) S.filter = "none";
      S.globalAlpha = 1;
      S.globalCompositeOperation = "source-over";
    }

    const n = Math.round(params.bokeh);
    while (this.bokehs.length < n) this.bokehs.push(this.newBokeh(geo));
    if (this.bokehs.length > n) this.bokehs.length = n;
    if (n > 0) {
      if (!this.bokehSpr) this.bokehSpr = makeBokehSprite();
      const k = 1 + 0.6 * params.parallax;
      const z = 1 + (cam.z - 1) * k;
      const ox = (cam.x - W / 2) * k;
      const oy = (cam.y - H / 2) * k;
      S.setTransform(DPR, 0, 0, DPR, 0, 0);
      S.globalCompositeOperation = "lighter";
      for (const b of this.bokehs) {
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.x < -0.15 * W) b.x += 1.3 * W;
        if (b.x > 1.15 * W) b.x -= 1.3 * W;
        if (b.y < -0.15 * H) b.y += 1.3 * H;
        if (b.y > 1.15 * H) b.y -= 1.3 * H;
        const sx = (b.x - W / 2 - ox) * z + W / 2;
        const sy = (b.y - H / 2 - oy) * z + H / 2;
        const r = b.r * z;
        S.globalAlpha = Math.min(
          1,
          b.a *
            params.bokehBright *
            (0.75 + 0.25 * Math.sin(totalTime * 0.8 + b.ph)) *
            (1 + env * 0.3),
        );
        S.drawImage(this.bokehSpr, sx - r * b.st, sy - r, 2 * r * b.st, 2 * r);
      }
      S.globalAlpha = 1;
      S.globalCompositeOperation = "source-over";
    }

    if (params.vignette > 0) {
      S.setTransform(DPR, 0, 0, DPR, 0, 0);
      const vg = S.createRadialGradient(
        W * 0.45,
        H * 0.5,
        Math.min(W, H) * 0.35,
        W * 0.45,
        H * 0.5,
        Math.hypot(W, H) * 0.62,
      );
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(1, `rgba(0,0,0,${Math.min(1, 0.75 * params.vignette)})`);
      S.fillStyle = vg;
      S.fillRect(0, 0, W, H);
    }

    if (params.scan > 0) {
      S.setTransform(DPR, 0, 0, DPR, 0, 0);
      S.fillStyle = "rgba(0,0,0,0.16)";
      for (let y = 0; y < H; y += 3) {
        S.fillRect(0, y, W, 1);
      }
    }
  }

  dispose() {
    this.farC = null;
    this.glowC = null;
    this.bokehs = [];
    this.bokehSpr = null;
  }
}
