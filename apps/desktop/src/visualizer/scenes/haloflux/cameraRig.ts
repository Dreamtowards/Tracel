import type { AudioSignalFrame } from "../../types";
import { clamp, easeIO, type Point2D, type StageGeometry } from "./math";

type Shot = { x: number; y: number; z: number; hold: number };

export class CameraRig {
  readonly cam = { x: 0, y: 0, z: 1 };
  private shots: Shot[] = [];
  private shotI = 0;
  private shotT = 0;
  private phase: "hold" | "move" = "hold";
  private from = { x: 0, y: 0, z: 1 };
  private geo: StageGeometry | null = null;

  private baseX = 0;
  private baseY = 0;
  private baseZ = 1;
  private targetPunchZ = 0;
  private punchZ = 0;
  private breathZ = 0;
  private elapsed = 0;
  private lastPunchAt = -Infinity;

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
    this.baseX = this.shots[0].x;
    this.baseY = this.shots[0].y;
    this.baseZ = this.shots[0].z;
    this.targetPunchZ = 0;
    this.punchZ = 0;
    this.breathZ = 0;
    this.elapsed = 0;
    this.lastPunchAt = -Infinity;
    Object.assign(this.cam, {
      x: this.baseX,
      y: this.baseY,
      z: this.baseZ,
    });
  }

  update(
    dtRaw: number,
    enabled: boolean,
    camZoom: number,
    audio?: AudioSignalFrame,
    beatZoom = 0.5,
  ) {
    if (!this.geo) return;
    const dt = Number.isFinite(dtRaw) && dtRaw > 0 ? dtRaw : 0;
    this.elapsed += dt;
    const { W, H } = this.geo;

    // Two-stage smooth beat zoom envelope (gated by >= 0.42s cooldown, no random shake)
    if (audio && beatZoom > 0 && (audio.audible || !audio.active)) {
      if (
        (audio.isBeat || audio.isDownbeat) &&
        this.elapsed - this.lastPunchAt >= 0.42
      ) {
        const hitBase = audio.accent
          ? 0.022
          : audio.isDownbeat
            ? 0.018
            : 0.008;
        this.targetPunchZ = Math.min(
          0.036,
          Math.max(this.targetPunchZ, hitBase * beatZoom),
        );
        this.lastPunchAt = this.elapsed;
      }
    }
    this.targetPunchZ *= Math.exp(-dt * 4.8);
    this.punchZ +=
      (this.targetPunchZ - this.punchZ) * (1 - Math.exp(-dt * 10));

    const targetBreath =
      audio && beatZoom > 0 && (audio.audible || !audio.active)
        ? audio.bassPunch * 0.012 * beatZoom
        : 0;
    this.breathZ +=
      (targetBreath - this.breathZ) * (1 - Math.exp(-dt * 3.5));

    if (!enabled || this.shots.length === 0) {
      this.baseX = W / 2;
      this.baseY = H / 2;
      this.baseZ = 1;
    } else {
      const zf = (z: number) => 1 + (z - 1) * camZoom;
      const pace =
        audio && audio.active && audio.audible
          ? clamp(0.85 + 0.3 * audio.motion, 0.8, 1.25)
          : 1;
      this.shotT += dt * pace;

      const cur = this.shots[this.shotI];
      const nxt = this.shots[(this.shotI + 1) % this.shots.length];
      if (this.phase === "hold") {
        const k = Math.min(1, this.shotT / cur.hold);
        this.baseX = cur.x;
        this.baseY = cur.y + (cur.z > 1 ? Math.sin(k * Math.PI) * 6 : 0);
        this.baseZ = zf(cur.z) * (1 + 0.05 * k * camZoom);
        const downbeatCut =
          !!audio?.isDownbeat && this.shotT >= cur.hold * 0.72;
        if (this.shotT >= cur.hold || downbeatCut) {
          this.phase = "move";
          this.shotT = 0;
          this.from = { x: this.baseX, y: this.baseY, z: this.baseZ };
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
        this.baseZ = Math.max(1, z);
        this.baseX = this.from.x + (nxt.x - this.from.x) * e;
        this.baseY = this.from.y + (nxt.y - this.from.y) * e;
        if (this.shotT >= dur) {
          this.shotI = (this.shotI + 1) % this.shots.length;
          this.phase = "hold";
          this.shotT = 0;
        }
      }
    }

    const effectiveZ = Math.max(1, this.baseZ * (1 + this.punchZ + this.breathZ));
    this.cam.z = effectiveZ;
    this.cam.x = this.baseX;
    this.cam.y = this.baseY;

    const hw = W / (2 * effectiveZ);
    const hh = H / (2 * effectiveZ);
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
