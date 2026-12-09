export type AudioSourceMode = "system" | "demo";

export type VisualizerFrameDto = {
  capturedAtMs: number;
  bands: number[] | null;
  levels: [number, number, number] | null;
  rms: number;
  flux: number;
  error: string | null;
};

export type AudioSignalFrame = {
  mode: AudioSourceMode;
  active: boolean;
  audible: boolean;
  bands: Float32Array;
  norm: Float32Array;
  levels: {
    low: number;
    mid: number;
    high: number;
  };
  rms: number;
  loudness: number;
  motion: number;
  onset: number;
  accent: boolean;
  mesh: number;
  bpm: number | null;
  beatConfidence: number;
  beatPhase: number;
  beatIndex: number;
  isBeat: boolean;
  isDownbeat: boolean;
  bassPunch: number;
  revision: number;
  bandAt: (t: number) => number;
};

export type ParamDef = {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  group: string;
  kind?: "range" | "toggle";
  rebuild?: string;
};

export type ScenePreset<TParams extends Record<string, number>> = {
  label: string;
  values: TParams;
};

export type VisualizerMediaInfo = {
  title: string;
  artist: string;
  playing: boolean;
  accentRgb: string | null;
  trackKey: string | null;
};

export type SceneContext = {
  canvas: HTMLCanvasElement;
  getSize: () => { width: number; height: number; dpr: number };
};

export interface SceneInstance<
  TParams extends Record<string, number> = Record<string, number>,
> {
  resize(width: number, height: number, dpr: number): void;
  onParamChange?(rebuilds: ReadonlySet<string>, params: TParams): void;
  updateAndRender(
    dt: number,
    totalTime: number,
    audio: AudioSignalFrame,
    media: VisualizerMediaInfo,
    params: TParams,
  ): void;
  dispose(): void;
}

export interface VisualizerScene<
  TParams extends Record<string, number> = Record<string, number>,
> {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly renderer: "canvas2d" | "webgl2";
  readonly paramSchema: readonly ParamDef[];
  readonly defaultPreset: string;
  readonly presets: Readonly<Record<string, ScenePreset<TParams>>>;
  create(ctx: SceneContext, initialParams: TParams): SceneInstance<TParams>;
}
