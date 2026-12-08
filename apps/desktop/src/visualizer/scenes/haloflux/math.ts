export const TAU = Math.PI * 2;
export const FONT_MONO =
  'ui-monospace,"Cascadia Mono","SF Mono","JetBrains Mono",Consolas,monospace';

export type Point2D = { x: number; y: number };

export type Curve2D = {
  p0: Point2D;
  c: Point2D;
  p1: Point2D;
};

export type StageGeometry = {
  W: number;
  H: number;
  DPR: number;
  cx: number;
  cy: number;
  R: number;
  RO: number;
  RMAX: number;
  thV: number;
  thS: number;
};

export type OffscreenSurface = HTMLCanvasElement & {
  x: CanvasRenderingContext2D;
};

export const rnd = () => Math.random();
export const rr = (a: number, b: number) => a + rnd() * (b - a);
export const pick = <T>(a: readonly T[]): T => a[(rnd() * a.length) | 0];
export const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;
export const clamp = (v: number, a: number, b: number) =>
  Math.max(a, Math.min(b, v));
export const normA = (a: number) => (((a + Math.PI) % TAU) + TAU) % TAU - Math.PI;
export const hash = (x: number) => {
  const s = Math.sin(x * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};

export const easeIO = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
export const easeO = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeOX = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));

export function qpt(cv: Curve2D, t: number): Point2D {
  const u = 1 - t;
  return {
    x: u * u * cv.p0.x + 2 * u * t * cv.c.x + t * t * cv.p1.x,
    y: u * u * cv.p0.y + 2 * u * t * cv.c.y + t * t * cv.p1.y,
  };
}

export function createSurface(
  w: number,
  h: number,
  scale = 1,
): OffscreenSurface {
  const c = document.createElement("canvas") as OffscreenSurface;
  c.width = Math.max(1, Math.ceil(w * scale));
  c.height = Math.max(1, Math.ceil(h * scale));
  const ctx = c.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable");
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  c.x = ctx;
  return c;
}
