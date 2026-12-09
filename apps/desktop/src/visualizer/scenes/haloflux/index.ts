import type {
  AudioSignalFrame,
  SceneContext,
  SceneInstance,
  VisualizerMediaInfo,
  VisualizerScene,
} from "../../types";
import { CameraRig } from "./cameraRig";
import { DataRingLayer } from "./dataRing";
import { InnerWebLayer } from "./innerWeb";
import type { StageGeometry } from "./math";
import { OuterFieldLayer } from "./outerField";
import {
  HALOFLUX_PARAM_SCHEMA,
  HALOFLUX_PRESETS,
  type HalofluxParams,
} from "./params";
import { FAR_SCALE, GLOW_SCALE, PostEffectsLayer } from "./postEffects";

const DEMO_PATTERN = [0.5, 0.25, 0.25, 0.5, 0.5, 0.75, 0.25, 0.25, 0.25, 1.0];

class HalofluxInstance implements SceneInstance<HalofluxParams> {
  private ctx2d: CanvasRenderingContext2D;
  private hasFilter: boolean;
  private geo: StageGeometry | null = null;
  private camera = new CameraRig();
  private innerWeb = new InnerWebLayer();
  private dataRing = new DataRingLayer();
  private outerField = new OuterFieldLayer();
  private post = new PostEffectsLayer();

  private beatT = 0.4;
  private beatI = 0;
  private sinceBeat = 9;
  private beatN = 0;
  private env = 0;
  private currentParams: HalofluxParams;

  constructor(
    private sceneCtx: SceneContext,
    initialParams: HalofluxParams,
  ) {
    const context = sceneCtx.canvas.getContext("2d");
    if (!context) {
      throw new Error("2D canvas context unavailable");
    }
    this.ctx2d = context;
    this.hasFilter = "filter" in context;
    this.currentParams = { ...initialParams };
    const size = sceneCtx.getSize();
    if (size.width >= 20 && size.height >= 20) {
      this.rebuildGeometry(size.width, size.height, size.dpr, this.currentParams);
    }
  }

  private rebuildGeometry(
    width: number,
    height: number,
    dpr: number,
    params: HalofluxParams,
  ) {
    const W = width;
    const H = height;
    const cx = W * 0.07;
    const cy = H * 0.5;
    const R = Math.max(H * 0.78, W * 0.3);
    const RO = R + Math.max(90, Math.min(240, H * 0.3, W * 0.13)) * params.ringWidth;
    const RMAX = Math.hypot(W - cx, H / 2) + 60;
    const thV = Math.asin(Math.min(1, (H / 2 + 60) / R));
    const thS = Math.asin(Math.min(1, (H / 2 + 40) / RO));

    this.geo = { W, H, DPR: dpr, cx, cy, R, RO, RMAX, thV, thS };
    this.currentParams = { ...params };

    this.innerWeb.resize(this.geo, params, this.hasFilter);
    this.dataRing.build(this.geo);
    this.outerField.build(this.ctx2d, this.geo, this.dataRing.ringRot, params);
    this.post.resize(this.geo);
    this.camera.build(this.geo);
  }

  resize(width: number, height: number, dpr: number) {
    if (width < 20 || height < 20) return;
    this.rebuildGeometry(width, height, dpr, this.currentParams);
  }

  onParamChange(rebuilds: ReadonlySet<string>, params: HalofluxParams) {
    const prevRingWidth = this.currentParams.ringWidth;
    this.currentParams = { ...params };
    if (!this.geo) return;
    if (rebuilds.has("resize") || Math.abs(params.ringWidth - prevRingWidth) > 1e-4) {
      const size = this.sceneCtx.getSize();
      if (size.width >= 20 && size.height >= 20) {
        this.rebuildGeometry(size.width, size.height, size.dpr, params);
      }
      return;
    }
    if (rebuilds.has("web")) {
      this.innerWeb.rebuildWeb(this.geo, params);
    }
    if (rebuilds.has("slots")) {
      this.dataRing.invalidateSlots();
    }
    if (rebuilds.has("flyers")) {
      this.outerField.initFlyers(this.geo, this.dataRing.ringRot, params);
    }
  }

  private updateBeat(dt: number, audio: AudioSignalFrame, params: HalofluxParams) {
    if (!this.geo) return;
    if (audio.active) {
      if (audio.audible && (audio.isBeat || audio.onset > 0)) {
        const strength = Math.max(
          audio.onset,
          audio.isDownbeat ? 0.72 : audio.isBeat ? 0.45 : 0,
        );
        this.dataRing.onAudioOnset(
          strength,
          params,
          audio.isDownbeat,
          audio.bpm,
        );
        this.innerWeb.onAudioOnset(
          strength,
          this.geo,
          this.dataRing.ringRot,
          params,
        );
        this.outerField.onAudioOnset(
          strength,
          this.geo,
          this.dataRing.ringRot,
          params,
        );
      }
      this.env = audio.audible
        ? Math.max(audio.mesh, audio.motion * 0.85, audio.bassPunch * 0.9)
        : 0;
      return;
    }

    this.sinceBeat += dt;
    this.beatT -= dt;
    if (this.beatT <= 0) {
      this.beatT +=
        (DEMO_PATTERN[this.beatI++ % DEMO_PATTERN.length] * 0.92) /
        Math.max(0.1, params.tempo);
      this.sinceBeat = 0;
      this.beatN++;
      this.dataRing.onDemoBeat(params);
      this.innerWeb.onDemoBeat(this.beatN, this.geo, this.dataRing.ringRot, params);
      this.outerField.onDemoBeat(this.beatN, this.geo, this.dataRing.ringRot, params);
    }
    this.env = Math.exp(-this.sinceBeat * 4.5);
  }

  updateAndRender(
    dt: number,
    totalTime: number,
    audio: AudioSignalFrame,
    media: VisualizerMediaInfo,
    params: HalofluxParams,
  ) {
    if (!this.geo) return;
    this.currentParams = params;
    const geo = this.geo;
    const S = this.ctx2d;

    this.updateBeat(dt, audio, params);
    this.camera.update(dt, params.camera > 0, params.camZoom, audio, params.beatZoom);
    this.outerField.updatePalette(S, geo, media.accentRgb, params.coverTint);
    this.outerField.update(dt, totalTime, this.env, audio, geo, this.dataRing.ringRot, params);
    this.innerWeb.update(dt, this.env, audio, geo, this.camera.cam, this.dataRing.ringRot, params);
    this.dataRing.update(dt, audio, params);

    S.setTransform(geo.DPR, 0, 0, geo.DPR, 0, 0);
    S.globalCompositeOperation = "source-over";
    S.globalAlpha = 1;
    S.fillStyle = "#08090b";
    S.fillRect(0, 0, geo.W, geo.H);

    const glowC = this.post.glowC;
    if (!glowC) return;
    const G = glowC.x;
    G.setTransform(1, 0, 0, 1, 0, 0);
    G.clearRect(0, 0, glowC.width, glowC.height);
    this.camera.applyTransform(G, 1 / GLOW_SCALE);
    G.globalCompositeOperation = "lighter";

    this.camera.applyParallaxTransform(S, geo.DPR, 1 - 0.1 * params.parallax);
    this.innerWeb.drawWebAndRunners(S, dt, this.env, audio, geo, params);

    this.camera.applyTransform(S, geo.DPR);
    this.post.drawRingShadow(S, geo, params);
    this.innerWeb.drawComets(
      S,
      G,
      dt,
      audio,
      geo,
      this.dataRing.ringRot,
      params,
      (ang) => this.dataRing.flashSlotAt(ang),
    );

    S.globalCompositeOperation = "lighter";
    this.outerField.drawLanes(S, geo);

    const farC = this.post.farC;
    if (farC) {
      const F = farC.x;
      F.setTransform(1, 0, 0, 1, 0, 0);
      F.globalAlpha = 1;
      F.globalCompositeOperation = "source-over";
      F.clearRect(0, 0, farC.width, farC.height);
      this.camera.applyTransform(F, FAR_SCALE);
      F.globalCompositeOperation = "lighter";
      this.outerField.drawFar(F, totalTime, audio, geo, this.dataRing.ringRot, params);

      S.save();
      S.setTransform(geo.DPR, 0, 0, geo.DPR, 0, 0);
      S.globalCompositeOperation = "lighter";
      if (this.hasFilter && params.depthBlur > 0) {
        S.filter = `blur(${params.depthBlur}px)`;
      }
      S.globalAlpha = Math.min(1, params.depthDim);
      S.drawImage(farC, 0, 0, geo.W, geo.H);
      S.restore();
    }

    this.post.drawAtmosphere(S, geo, params, media.accentRgb, audio.bassPunch);
    this.outerField.drawNear(
      S,
      totalTime,
      audio,
      geo,
      this.dataRing.ringRot,
      this.camera.cam.z,
      params,
    );
    this.innerWeb.drawLiveComet(S, dt, audio, geo, this.camera.cam.z, params);
    this.dataRing.draw(S, dt, audio, geo, this.camera, params);
    this.post.drawGlowAndPost(
      S,
      dt,
      totalTime,
      this.env,
      geo,
      this.camera.cam,
      this.hasFilter,
      params,
      audio.bassPunch,
    );
  }

  dispose() {
    this.innerWeb.dispose();
    this.dataRing.dispose();
    this.outerField.dispose();
    this.post.dispose();
  }
}

export const HalofluxScene: VisualizerScene<HalofluxParams> = {
  id: "haloflux",
  name: "Haloflux 光环",
  description: "编织光场核心、数据圆环与多层径向光束的节拍/频谱舞台",
  renderer: "canvas2d",
  paramSchema: HALOFLUX_PARAM_SCHEMA,
  defaultPreset: "MINE",
  presets: HALOFLUX_PRESETS,
  create(ctx, initialParams) {
    return new HalofluxInstance(ctx, initialParams);
  },
};
