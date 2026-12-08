import { easeIO, type Point2D, type StageGeometry } from "./math";

type Shot = { x: number; y: number; z: number; hold: number };

export class CameraRig {
  readonly cam = { x: 0, y: 0, z: 1 };
  private shots: Shot[] = [];
  private shotI = 0;
  private shotT = 0;
  private phase: "hold" | "move" = "hold";
  private from = { x: 0, y: 0, z: 1 };
  private geo: StageGeometry | null = null;

  build(geo: StageGeometry) {
    this.geo = geo;
    const { cx, cy, R, RO, thS, W, H } = geo;
    const P = (a: number, r: number): Point2D => ({
      x: cx + Math.cos(a) * r,
      y: cy + Math.sin(a) * r,
    });
    const mid = (R + RO) / 2;
    this.shots = [
      { x: W / 2, y: H / 2, z: 1, hold: 4.5 },
      { ...P(-thS * 0.45, mid), z: 1.35, hold: 3.4 },
      { ...P(0.04, RO + 50), z: 1.15, hold: 3.2 },
      { x: W / 2, y: H / 2, z: 1, hold: 3.0 },
      { ...P(0.22, mid), z: 1.28, hold: 3.4 },
      { ...P(thS * 0.5, mid), z: 1.4, hold: 3.0 },
      { ...P(-0.12, RO + 40), z: 1.15, hold: 3.2 },
    ];
    this.shotI = 0;
    this.shotT = 0;
    this.phase = "hold";
    Object.assign(this.cam, {
      x: this.shots[0].x,
      y: this.shots[0].y,
      z: this.shots[0].z,
    });
  }

  update(dt: number, enabled: boolean, camZoom: number) {
    if (!this.geo) return;
    const { W, H } = this.geo;
    if (!enabled || this.shots.length === 0) {
      this.cam.x = W / 2;
      this.cam.y = H / 2;
      this.cam.z = 1;
      return;
    }
    const zf = (z: number) => 1 + (z - 1) * camZoom;
    this.shotT += dt;
    const cur = this.shots[this.shotI];
    const nxt = this.shots[(this.shotI + 1) % this.shots.length];
    if (this.phase === "hold") {
      const k = this.shotT / cur.hold;
      this.cam.x = cur.x;
      this.cam.y = cur.y + (cur.z > 1 ? Math.sin(k * Math.PI) * 6 : 0);
      this.cam.z = zf(cur.z) * (1 + 0.05 * k * camZoom);
      if (this.shotT >= cur.hold) {
        this.phase = "move";
        this.shotT = 0;
        this.from = { ...this.cam };
      }
    } else {
      const dur = 2.2;
      const e = easeIO(Math.min(1, this.shotT / dur));
      const lz =
        Math.log(this.from.z) +
        (Math.log(zf(nxt.z)) - Math.log(this.from.z)) * e;
      let z = Math.exp(lz);
      if (this.from.z > 1.2 && zf(nxt.z) > 1.2) {
        z *= 1 - 0.4 * Math.sin(Math.PI * e);
      }
      this.cam.z = Math.max(1, z);
      this.cam.x = this.from.x + (nxt.x - this.from.x) * e;
      this.cam.y = this.from.y + (nxt.y - this.from.y) * e;
      if (this.shotT >= dur) {
        this.shotI = (this.shotI + 1) % this.shots.length;
        this.phase = "hold";
        this.shotT = 0;
      }
    }
    const hw = W / (2 * this.cam.z);
    const hh = H / (2 * this.cam.z);
    this.cam.x = Math.max(hw, Math.min(W - hw, this.cam.x));
    this.cam.y = Math.max(hh, Math.min(H - hh, this.cam.y));
  }

  applyTransform(ctx: CanvasRenderingContext2D, d: number) {
    if (!this.geo) return;
    const { W, H } = this.geo;
    ctx.setTransform(
      d * this.cam.z,
      0,
      0,
      d * this.cam.z,
      d * (W / 2 - this.cam.x * this.cam.z),
      d * (H / 2 - this.cam.y * this.cam.z),
    );
  }

  applyParallaxTransform(ctx: CanvasRenderingContext2D, d: number, k: number) {
    if (!this.geo) return;
    const { W, H } = this.geo;
    const z = 1 + (this.cam.z - 1) * k;
    const x = W / 2 + (this.cam.x - W / 2) * k;
    const y = H / 2 + (this.cam.y - H / 2) * k;
    ctx.setTransform(
      d * z,
      0,
      0,
      d * z,
      d * (W / 2 - x * z),
      d * (H / 2 - y * z),
    );
  }

  toScreen(x: number, y: number): Point2D {
    if (!this.geo) return { x, y };
    const { W, H } = this.geo;
    return {
      x: (x - this.cam.x) * this.cam.z + W / 2,
      y: (y - this.cam.y) * this.cam.z + H / 2,
    };
  }
}
