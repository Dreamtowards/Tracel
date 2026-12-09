import type {
  AudioSignalFrame,
  ParamDef,
  SceneContext,
  SceneInstance,
  ScenePreset,
  VisualizerMediaInfo,
  VisualizerScene,
} from "../../types";

type HorizonParams = {
  ribbonLayers: number;
  amplitude: number;
  ringScale: number;
  glow: number;
  speed: number;
  audioSense: number;
  coverTint: number;
};

const PARAM_SCHEMA: readonly ParamDef[] = [
  { key: "audioSense", label: "拍点灵敏度", min: 0, max: 2, step: 0.05, group: "声音响应" },
  { key: "amplitude", label: "频谱振幅", min: 0.3, max: 2.5, step: 0.05, group: "声纹" },
  { key: "ribbonLayers", label: "地平线波层数", min: 1, max: 8, step: 1, group: "声纹" },
  { key: "ringScale", label: "中心声环尺寸", min: 0.5, max: 1.8, step: 0.05, group: "声纹" },
  { key: "speed", label: "流动速度", min: 0.2, max: 2.5, step: 0.05, group: "全局" },
  { key: "glow", label: "辉光强度", min: 0, max: 2, step: 0.05, group: "全局" },
  { key: "coverTint", label: "封面主题色融合", min: 0, max: 1, step: 0.05, group: "全局" },
];

const DEFAULT_PARAMS: HorizonParams = {
  ribbonLayers: 5,
  amplitude: 1.2,
  ringScale: 1.0,
  glow: 1.0,
  speed: 1.0,
  audioSense: 1.4,
  coverTint: 0.75,
};

const PRESETS: Record<string, ScenePreset<HorizonParams>> = {
  DEFAULT: { label: "标准声纹", values: DEFAULT_PARAMS },
  CALM: {
    label: "静谧低对比",
    values: { ...DEFAULT_PARAMS, ribbonLayers: 3, amplitude: 0.75, glow: 0.5, speed: 0.65 },
  },
};

class HorizonInstance implements SceneInstance<HorizonParams> {
  private ctx2d: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private phase = 0;
  private pulse = 0;
  private shockwaves: { age: number; strength: number }[] = [];

  constructor(sceneCtx: SceneContext) {
    const context = sceneCtx.canvas.getContext("2d");
    if (!context) throw new Error("2D canvas context unavailable");
    this.ctx2d = context;
    const size = sceneCtx.getSize();
    this.resize(size.width, size.height, size.dpr);
  }

  resize(width: number, height: number, dpr: number) {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
  }

  updateAndRender(
    dt: number,
    totalTime: number,
    audio: AudioSignalFrame,
    media: VisualizerMediaInfo,
    params: HorizonParams,
  ) {
    const S = this.ctx2d;
    const W = this.width;
    const H = this.height;
    if (W < 20 || H < 20) return;

    this.phase += dt * params.speed * (0.8 + audio.motion * 1.4);
    if (audio.isBeat || audio.onset > 0) {
      this.pulse = Math.max(
        this.pulse,
        audio.onset,
        audio.isDownbeat ? 0.85 : 0.55,
      );
    }
    this.pulse *= Math.exp(-dt * 6);

    if (audio.isDownbeat || audio.accent) {
      this.shockwaves.push({
        age: 0,
        strength: Math.max(0.6, audio.onset, audio.bassPunch),
      });
    }
    for (const sw of this.shockwaves) sw.age += dt;
    while (this.shockwaves.length && this.shockwaves[0].age >= 0.75) {
      this.shockwaves.shift();
    }

    S.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    S.globalCompositeOperation = "source-over";
    S.fillStyle = "#08090b";
    S.fillRect(0, 0, W, H);

    const accent = media.accentRgb ?? "152, 224, 207";
    const mixTint = params.coverTint;
    const cx = W * 0.5;
    const cy = H * 0.48;
    const punchScale = 1 + audio.bassPunch * 0.08 + Math.sin(audio.beatPhase * Math.PI) * 0.025;
    const baseR = Math.min(W, H) * 0.22 * params.ringScale * punchScale;

    // Ambient backdrop bloom
    const glowR = baseR * (2.2 + 0.7 * this.pulse + 0.3 * audio.bassPunch);
    const bg = S.createRadialGradient(cx, cy, baseR * 0.15, cx, cy, glowR);
    bg.addColorStop(0, `rgba(${accent}, ${0.14 * mixTint + 0.05 + 0.08 * audio.bassPunch})`);
    bg.addColorStop(0.55, `rgba(180, 175, 240, ${0.06 * params.glow})`);
    bg.addColorStop(1, "rgba(8, 9, 11, 0)");
    S.fillStyle = bg;
    S.fillRect(0, 0, W, H);

    // Multi-layered spectral horizon ribbons
    const layers = Math.max(1, Math.round(params.ribbonLayers));
    const points = 96;
    const horizonY = H * 0.56;
    for (let l = 0; l < layers; l++) {
      const ratio = l / Math.max(1, layers - 1);
      const yOffset = (l - (layers - 1) / 2) * 14;
      S.beginPath();
      for (let i = 0; i <= points; i++) {
        const t = i / points;
        const x = t * W;
        const window = Math.sin(t * Math.PI);
        const energy = audio.active
          ? audio.bandAt(Math.abs(t * 2 - 1) * 0.9)
          : 0.28 + 0.22 * Math.sin(t * 10 + this.phase * 1.4 + l);
        const wave =
          Math.sin(t * 14 + this.phase * (1.1 + ratio * 0.6) + l * 1.3) *
          (14 + energy * 110 * params.amplitude) *
          window;
        const y = horizonY + yOffset - wave;
        if (i === 0) S.moveTo(x, y);
        else S.lineTo(x, y);
      }
      S.strokeStyle =
        l % 2 === 0
          ? `rgba(${accent}, ${0.22 + 0.5 * (1 - ratio)})`
          : `rgba(240, 242, 248, ${0.14 + 0.45 * (1 - ratio)})`;
      S.lineWidth = l === 0 ? 1.6 : 1;
      S.stroke();
    }

    // Center radial spectrum crown
    const bars = 72;
    S.save();
    S.translate(cx, cy);
    S.globalCompositeOperation = "lighter";
    for (let i = 0; i < bars; i++) {
      const a = (i / bars) * Math.PI * 2 - Math.PI / 2;
      const mirror = Math.abs(((i / bars) * 2) % 2 - 1);
      const val = audio.active
        ? audio.bandAt(mirror)
        : 0.25 + 0.25 * Math.sin(totalTime * 2.2 + i * 0.35) ** 2;
      const len = (10 + val * 68 * params.amplitude) * (1 + this.pulse * 0.25);
      const r0 = baseR * (1 + this.pulse * 0.04);
      const r1 = r0 + len;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      S.strokeStyle =
        i % 3 === 0
          ? `rgba(${accent}, ${0.35 + val * 0.65})`
          : `rgba(235, 238, 244, ${0.22 + val * 0.7})`;
      S.lineWidth = 1.6;
      S.beginPath();
      S.moveTo(ca * r0, sa * r0);
      S.lineTo(ca * r1, sa * r1);
      S.stroke();
    }
    S.strokeStyle = `rgba(244, 245, 247, ${0.35 + 0.4 * this.pulse + 0.2 * audio.bassPunch})`;
    S.lineWidth = 1.1 + audio.bassPunch * 0.8;
    S.beginPath();
    S.arc(0, 0, baseR * 0.94, 0, Math.PI * 2);
    S.stroke();

    // Expanding shockwave rings on downbeat / accent
    for (const sw of this.shockwaves) {
      const t = sw.age / 0.75;
      const r = baseR * (0.98 + 1.65 * (1 - (1 - t) ** 2));
      S.strokeStyle = `rgba(${accent}, ${sw.strength * 0.65 * (1 - t)})`;
      S.lineWidth = 1.6 * (1 - t * 0.5);
      S.beginPath();
      S.arc(0, 0, r, 0, Math.PI * 2);
      S.stroke();
    }
    S.restore();
  }

  dispose() {
    this.shockwaves = [];
  }
}

export const SpectralHorizonScene: VisualizerScene<HorizonParams> = {
  id: "spectral-horizon",
  name: "极简声纹环",
  description: "随封面主色与频谱呼吸的环形声纹与多层波形地平线（扩展效果示例）",
  renderer: "canvas2d",
  paramSchema: PARAM_SCHEMA,
  defaultPreset: "DEFAULT",
  presets: PRESETS,
  create(ctx) {
    return new HorizonInstance(ctx);
  },
};
