import type { ParamDef, ScenePreset } from "../../types";

export type HalofluxParams = {
  tempo: number;
  camera: number;
  camZoom: number;
  glow: number;
  scan: number;

  ringSpeed: number;
  ringPause: number;
  ringWidth: number;
  rimBright: number;
  rimWidth: number;
  rimDensity: number;
  dataFlicker: number;

  webBright: number;
  webPulseBase: number;
  webPulseAmp: number;
  webSpin: number;
  runnerCount: number;
  runnerBright: number;
  runnerWidth: number;
  runnerSpeed: number;
  runnerVariety: number;
  cometPerBeat: number;
  cometBurst: number;
  cometTrickle: number;
  cometLines: number;
  cometWidth: number;
  cometBright: number;
  cometGlow: number;
  cometSpeed: number;
  cometFollow: number;

  beamBright: number;
  beamLen: number;
  beamWidth: number;
  beamBounce: number;
  beamGlow: number;
  dashBright: number;
  hazeCount: number;
  hazeBright: number;
  flyerCount: number;
  flyerBright: number;
  flyerWidth: number;
  flyerSpeed: number;
  burstRate: number;
  burstSize: number;
  burstBright: number;
  flareRate: number;
  flareBright: number;

  depthBlur: number;
  depthDim: number;
  webBlur: number;
  parallax: number;
  bokeh: number;
  bokehBright: number;
  atmos: number;
  ringShadow: number;
  vignette: number;

  audioReact: number;
  audioSense: number;
  audioComet: number;
  ringAudioDrive: number;
  beatZoom: number;
  coverTint: number;
};

export const HALOFLUX_PARAM_SCHEMA: readonly ParamDef[] = [
  { key: "audioReact", label: "声音响应 总量", min: 0, max: 2, step: 0.05, group: "声音响应" },
  { key: "audioSense", label: "拍点灵敏度", min: 0, max: 2, step: 0.05, group: "声音响应" },
  { key: "audioComet", label: "圈内彗星束 亮度", min: 0, max: 1, step: 0.05, group: "声音响应" },
  { key: "ringAudioDrive", label: "圆环随音乐驱动", min: 0, max: 2, step: 0.05, group: "声音响应" },
  { key: "beatZoom", label: "节拍缩放脉冲", min: 0, max: 2, step: 0.05, group: "声音响应" },
  { key: "coverTint", label: "封面主题色融合", min: 0, max: 1, step: 0.05, group: "声音响应" },

  { key: "tempo", label: "整体节拍速度", min: 0.4, max: 2.5, step: 0.05, group: "全局" },
  { key: "camera", label: "自动运镜", min: 0, max: 1, step: 1, group: "全局", kind: "toggle" },
  { key: "camZoom", label: "运镜推近幅度", min: 0, max: 2, step: 0.05, group: "全局" },
  { key: "glow", label: "柔光层强度", min: 0, max: 1.5, step: 0.05, group: "全局" },
  { key: "scan", label: "扫描线", min: 0, max: 1, step: 1, group: "全局", kind: "toggle" },

  { key: "ringSpeed", label: "圆环转动幅度/速度", min: 0, max: 3, step: 0.05, group: "圆环" },
  { key: "ringPause", label: "圆环停顿时长", min: 0, max: 3, step: 0.05, group: "圆环" },
  { key: "ringWidth", label: "环带厚度", min: 0.6, max: 1.6, step: 0.02, group: "圆环", rebuild: "resize" },
  { key: "rimBright", label: "内外缘细线亮度", min: 0, max: 2, step: 0.05, group: "圆环" },
  { key: "rimWidth", label: "内外缘细线带宽度", min: 0.3, max: 2.5, step: 0.05, group: "圆环", rebuild: "slots" },
  { key: "rimDensity", label: "内外缘细线 密度", min: 0.3, max: 3, step: 0.05, group: "圆环" },
  { key: "dataFlicker", label: "数据块刷新/闪烁", min: 0, max: 4, step: 0.1, group: "圆环" },

  { key: "webBright", label: "底层网线亮度", min: 0.1, max: 3, step: 0.05, group: "圈内", rebuild: "web" },
  { key: "webPulseBase", label: "网线闪烁层基础亮度", min: 0, max: 1, step: 0.02, group: "圈内" },
  { key: "webPulseAmp", label: "网线闪烁层节拍亮度", min: 0, max: 1, step: 0.02, group: "圈内" },
  { key: "webSpin", label: "网线整体转速", min: 0, max: 5, step: 0.1, group: "圈内" },
  { key: "runnerCount", label: "单独亮线 数量", min: 0, max: 900, step: 1, group: "圈内" },
  { key: "runnerBright", label: "单独亮线 亮度", min: 0, max: 2, step: 0.05, group: "圈内" },
  { key: "runnerWidth", label: "单独亮线 粗细", min: 0.3, max: 3, step: 0.05, group: "圈内" },
  { key: "runnerSpeed", label: "单独亮线 速度", min: 0.1, max: 4, step: 0.05, group: "圈内" },
  { key: "runnerVariety", label: "单独亮线 速度差异", min: 0, max: 1, step: 0.05, group: "圈内" },
  { key: "cometPerBeat", label: "成组光束 每拍数量", min: 0, max: 6, step: 0.1, group: "圈内" },
  { key: "cometBurst", label: "成组光束 重拍爆发数", min: 0, max: 12, step: 0.5, group: "圈内" },
  { key: "cometTrickle", label: "成组光束 拍间零星(每秒)", min: 0, max: 6, step: 0.1, group: "圈内" },
  { key: "cometLines", label: "成组光束 每组线数", min: 0.3, max: 3, step: 0.05, group: "圈内" },
  { key: "cometWidth", label: "成组光束 宽度", min: 0.3, max: 3, step: 0.05, group: "圈内" },
  { key: "cometBright", label: "成组光束 亮度", min: 0.1, max: 2.5, step: 0.05, group: "圈内" },
  { key: "cometGlow", label: "成组光束 柔光", min: 0, max: 3, step: 0.05, group: "圈内" },
  { key: "cometSpeed", label: "成组光束 速度", min: 0.3, max: 3, step: 0.05, group: "圈内" },
  { key: "cometFollow", label: "成组光束跟随圆环", min: 0, max: 1, step: 1, group: "圈内", kind: "toggle" },

  { key: "beamBright", label: "伸缩光束 亮度", min: 0, max: 2.5, step: 0.05, group: "环外" },
  { key: "beamLen", label: "伸缩光束 长度", min: 0.2, max: 1.8, step: 0.05, group: "环外" },
  { key: "beamWidth", label: "伸缩光束 线粗细", min: 0.3, max: 3, step: 0.05, group: "环外" },
  { key: "beamBounce", label: "回弹波浪层 强度", min: 0, max: 2, step: 0.05, group: "环外" },
  { key: "beamGlow", label: "伸缩光束 柔光", min: 0, max: 6, step: 0.1, group: "环外" },
  { key: "dashBright", label: "流动短线 亮度", min: 0, max: 2, step: 0.05, group: "环外" },
  { key: "hazeCount", label: "宽光带 数量", min: 0, max: 30, step: 1, group: "环外" },
  { key: "hazeBright", label: "宽光带 亮度", min: 0, max: 3, step: 0.05, group: "环外" },
  { key: "flyerCount", label: "飞出流线(单独) 数量", min: 0, max: 3, step: 0.05, group: "环外", rebuild: "flyers" },
  { key: "flyerBright", label: "飞出流线(单独) 亮度", min: 0, max: 3, step: 0.05, group: "环外" },
  { key: "flyerWidth", label: "飞出流线 粗细", min: 0.3, max: 3, step: 0.05, group: "环外" },
  { key: "flyerSpeed", label: "飞出流线 速度", min: 0.2, max: 3, step: 0.05, group: "环外" },
  { key: "burstRate", label: "飞出流线(成组) 频率", min: 0, max: 5, step: 0.1, group: "环外" },
  { key: "burstSize", label: "飞出流线(成组) 每组数量", min: 0.2, max: 3, step: 0.05, group: "环外" },
  { key: "burstBright", label: "飞出流线(成组) 亮度", min: 0, max: 2.5, step: 0.05, group: "环外" },
  { key: "flareRate", label: "根部闪光 频率", min: 0, max: 5, step: 0.1, group: "环外" },
  { key: "flareBright", label: "根部闪光 亮度", min: 0, max: 2, step: 0.05, group: "环外" },

  { key: "depthBlur", label: "远景虚化 (环外远层)", min: 0, max: 5, step: 0.1, group: "空间层次" },
  { key: "depthDim", label: "远景亮度", min: 0, max: 1.5, step: 0.05, group: "空间层次" },
  { key: "webBlur", label: "圈内底层虚化", min: 0, max: 4, step: 0.1, group: "空间层次", rebuild: "web" },
  { key: "parallax", label: "视差 (运镜时远近错位)", min: 0, max: 1.5, step: 0.05, group: "空间层次" },
  { key: "bokeh", label: "前景光斑 数量", min: 0, max: 80, step: 1, group: "空间层次" },
  { key: "bokehBright", label: "前景光斑 亮度", min: 0, max: 3, step: 0.05, group: "空间层次" },
  { key: "atmos", label: "空间雾气", min: 0, max: 3, step: 0.05, group: "空间层次" },
  { key: "ringShadow", label: "圆环遮挡阴影", min: 0, max: 2, step: 0.05, group: "空间层次" },
  { key: "vignette", label: "暗角", min: 0, max: 1.5, step: 0.05, group: "空间层次" },
];

export const BASE_PARAMS: HalofluxParams = {
  tempo: 1, camera: 1, camZoom: 1, glow: 1, scan: 1,
  ringSpeed: 1, ringPause: 1, ringWidth: 1, rimBright: 1, rimWidth: 1, rimDensity: 1, dataFlicker: 1,
  webBright: 1, webPulseBase: 0.15, webPulseAmp: 0.85, webSpin: 1,
  runnerCount: 336, runnerBright: 1, runnerWidth: 1, runnerSpeed: 1, runnerVariety: 1,
  cometPerBeat: 1.1, cometBurst: 4, cometTrickle: 0, cometLines: 1, cometWidth: 1, cometBright: 1, cometGlow: 1.1, cometSpeed: 1, cometFollow: 0,
  beamBright: 1, beamBounce: 1, beamLen: 1, beamWidth: 1, beamGlow: 1, dashBright: 1, hazeCount: 8, hazeBright: 1,
  flyerCount: 1, flyerBright: 1, flyerWidth: 1, flyerSpeed: 1, burstRate: 1, burstSize: 1, burstBright: 1, flareRate: 1, flareBright: 1,
  depthBlur: 1.4, depthDim: 0.9, webBlur: 0.7, parallax: 0.6, bokeh: 16, bokehBright: 1, atmos: 1, ringShadow: 1, vignette: 0.7,
  audioReact: 1, audioSense: 1.5, audioComet: 1,
  ringAudioDrive: 0.55, beatZoom: 0.5, coverTint: 0.45,
};

const BAKED_MINE: HalofluxParams = {
  ...BASE_PARAMS,
  tempo: 2.5, camera: 1, camZoom: 1, glow: 1.1, scan: 1,
  ringSpeed: 3, ringPause: 1.2, ringWidth: 1.3, rimBright: 1.8, rimWidth: 1.3, rimDensity: 1.2, dataFlicker: 1,
  webBright: 0.9, webPulseBase: 0.1, webPulseAmp: 0.8, webSpin: 1,
  runnerCount: 788, runnerBright: 0.5, runnerWidth: 1, runnerSpeed: 0.6, runnerVariety: 0.4,
  cometPerBeat: 2.3, cometBurst: 9, cometTrickle: 1.5, cometLines: 1, cometWidth: 1, cometBright: 1, cometGlow: 1.1, cometSpeed: 0.8, cometFollow: 1,
  beamBright: 1.8, beamLen: 1.8, beamWidth: 0.7, beamBounce: 2, beamGlow: 3.5, dashBright: 1.9, hazeCount: 22, hazeBright: 1.5,
  flyerCount: 3, flyerBright: 3, flyerWidth: 1.4, flyerSpeed: 2.2, burstRate: 3.5, burstSize: 3, burstBright: 2.5, flareRate: 3.5, flareBright: 2,
  depthBlur: 0, depthDim: 0.1, webBlur: 0, parallax: 0, bokeh: 0, bokehBright: 0, atmos: 0, ringShadow: 0, vignette: 0,
};

export const HALOFLUX_PRESETS: Record<string, ScenePreset<HalofluxParams>> = {
  MINE: { label: "定稿默认", values: BAKED_MINE },
  A: {
    label: "预设 A 暗底",
    values: {
      ...BASE_PARAMS,
      webBright: 1.25, webPulseBase: 0.3, webPulseAmp: 0.4,
      runnerCount: 45, runnerVariety: 0,
      cometPerBeat: 2.5, cometBurst: 5, cometTrickle: 1.6, cometFollow: 1, cometGlow: 0.85,
    },
  },
  B: { label: "预设 B 亮线", values: { ...BASE_PARAMS } },
  CLUB: {
    label: "律动强化",
    values: {
      ...BAKED_MINE,
      ringAudioDrive: 0.9,
      beatZoom: 0.85,
      coverTint: 0.7,
      bokeh: 18,
      bokehBright: 1.1,
      atmos: 0.9,
      vignette: 0.45,
      depthDim: 0.45,
    },
  },
};
