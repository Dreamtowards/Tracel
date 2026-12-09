import type {
  AudioSignalFrame,
  AudioSourceMode,
  VisualizerFrameDto,
} from "../types";
import { BeatTracker } from "./BeatTracker";

export const VIS_BAND_COUNT = 24;
export const HISTORY_ROWS = 14;
export const WAVE_HISTORY_SAMPLES = 72;

const DEMO_BPM = 124;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Converts native WASAPI FFT snapshots (or demo mode) into smoothed per-frame
 * spectrum, loudness, onset, bass-punch, and phase-locked beat/BPM signals.
 */
export class AudioSignalEngine {
  readonly bands = new Float32Array(VIS_BAND_COUNT);
  readonly norm = new Float32Array(VIS_BAND_COUNT);
  readonly spectrumHistory: Float32Array[] = Array.from(
    { length: HISTORY_ROWS },
    () => new Float32Array(VIS_BAND_COUNT),
  );
  readonly levelHistory: Float32Array[] = Array.from(
    { length: WAVE_HISTORY_SAMPLES },
    () => new Float32Array(3),
  );

  spectrumHead = 0;
  levelHead = 0;

  private mode: AudioSourceMode = "system";
  private revision = 0;
  private latestFrame: VisualizerFrameDto | null = null;
  private latestReceivedAt = 0;

  private levels = { low: 0, mid: 0, high: 0 };
  private rms = 0;
  private loudness = 0;
  private motion = 0;
  private bassPunch = 0;
  private ceil = 0.3;
  private quietFor = 1;
  private mesh = 0;
  private accentWait = 0;
  private lastPeakTime = -Infinity;
  private totalTime = 0;
  private rmsBase = 0;
  private bassBase = 0;
  private fluxBase = 0;
  private latestFlux = 0;
  private spectrumTimer = 0;
  private levelTimer = 0;
  private pendingOnset = 0;

  private demoPhase = 0;
  private demoBeatIndex = 0;

  private beatTracker = new BeatTracker();
  private snapshot: AudioSignalFrame;

  constructor() {
    this.snapshot = this.buildEmptySnapshot();
  }

  private buildEmptySnapshot(): AudioSignalFrame {
    return {
      mode: this.mode,
      active: false,
      audible: false,
      bands: this.bands,
      norm: this.norm,
      levels: { low: 0, mid: 0, high: 0 },
      rms: 0,
      loudness: 0,
      motion: 0,
      onset: 0,
      accent: false,
      mesh: 0,
      bpm: null,
      beatConfidence: 0,
      beatPhase: 0,
      beatIndex: 0,
      isBeat: false,
      isDownbeat: false,
      bassPunch: 0,
      revision: this.revision,
      bandAt: (t: number) => this.sampleBand(t),
    };
  }

  private sampleBand(t: number): number {
    const x = clamp01(t) * (VIS_BAND_COUNT - 1);
    const i = x | 0;
    const f = x - i;
    const next = this.norm[Math.min(VIS_BAND_COUNT - 1, i + 1)];
    return this.norm[i] + (next - this.norm[i]) * f;
  }

  get lastSnapshot(): AudioSignalFrame {
    return this.snapshot;
  }

  setMode(next: AudioSourceMode) {
    if (next === this.mode) return;
    this.mode = next;
    this.reset();
  }

  getMode(): AudioSourceMode {
    return this.mode;
  }

  resetBeat() {
    this.beatTracker.reset();
    this.pendingOnset = 0;
    this.rmsBase = 0;
    this.bassBase = 0;
    this.fluxBase = 0;
    this.accentWait = 0;
  }

  reset() {
    this.bands.fill(0);
    this.norm.fill(0);
    this.spectrumHistory.forEach((row) => row.fill(0));
    this.levelHistory.forEach((row) => row.fill(0));
    this.spectrumHead = 0;
    this.levelHead = 0;
    this.levels = { low: 0, mid: 0, high: 0 };
    this.rms = 0;
    this.loudness = 0;
    this.motion = 0;
    this.bassPunch = 0;
    this.ceil = 0.3;
    this.quietFor = 1;
    this.mesh = 0;
    this.accentWait = 0;
    this.lastPeakTime = -Infinity;
    this.rmsBase = 0;
    this.bassBase = 0;
    this.fluxBase = 0;
    this.latestFlux = 0;
    this.spectrumTimer = 0;
    this.levelTimer = 0;
    this.pendingOnset = 0;
    this.demoPhase = 0;
    this.demoBeatIndex = 0;
    this.latestFrame = null;
    this.latestReceivedAt = 0;
    this.beatTracker.reset();
    this.revision++;
    this.snapshot = this.buildEmptySnapshot();
  }

  ingestNativeFrame(
    frame: VisualizerFrameDto | null,
    nowMs = performance.now(),
  ) {
    this.latestFrame = frame;
    this.latestReceivedAt = nowMs;
    if (!frame || !frame.bands || frame.bands.length === 0) {
      this.latestFlux = 0;
      return;
    }
    const flux = Number.isFinite(frame.flux) ? clamp01(frame.flux) : 0;
    this.latestFlux = flux;
    const rms = Number.isFinite(frame.rms) ? clamp01(frame.rms) : 0;
    const bass =
      frame.levels && Number.isFinite(frame.levels[0])
        ? clamp01(frame.levels[0])
        : 0;
    const contrast = Math.max(
      rms / (this.rmsBase + 0.012),
      bass / (this.bassBase + 0.025),
    );
    const fluxSpike = flux > Math.max(0.06, this.fluxBase * 1.32);
    if ((fluxSpike || contrast > 1.18) && (rms > 0.004 || bass > 0.045)) {
      const strength = clamp01(
        0.28 + 0.55 * flux + 0.42 * clamp01((contrast - 1.12) / 1.25),
      );
      this.pendingOnset = Math.max(this.pendingOnset, strength);
    }
  }

  step(
    dtRaw: number,
    sensitivity = 1.5,
    nowMs = performance.now(),
  ): AudioSignalFrame {
    const dt = Number.isFinite(dtRaw) && dtRaw > 0 ? dtRaw : 0;
    this.totalTime += dt;
    const active = this.mode === "system";
    const fresh =
      active &&
      this.latestFrame !== null &&
      this.latestFrame.bands !== null &&
      nowMs - this.latestReceivedAt < 350;

    let rawRms = 0;
    let signal = 0;
    const srcBands = fresh ? this.latestFrame!.bands! : null;

    for (let i = 0; i < VIS_BAND_COUNT; i++) {
      let target = 0;
      if (srcBands && srcBands.length > 0) {
        const idx = Math.min(
          srcBands.length - 1,
          Math.floor((i * srcBands.length) / VIS_BAND_COUNT),
        );
        const v = srcBands[idx];
        target = Number.isFinite(v) ? clamp01(v) : 0;
      }
      signal = Math.max(signal, target);
      const rate = target > this.bands[i] ? 32 : 9;
      this.bands[i] += (target - this.bands[i]) * (1 - Math.exp(-dt * rate));
    }

    let low = 0;
    let mid = 0;
    let high = 0;
    for (let i = 0; i < VIS_BAND_COUNT; i++) {
      if (i < 6) low += this.bands[i];
      else if (i < 16) mid += this.bands[i];
      else high += this.bands[i];
    }
    this.levels.low = low / 6;
    this.levels.mid = mid / 10;
    this.levels.high = high / (VIS_BAND_COUNT - 16);

    let frameFlux = 0;
    if (fresh && this.latestFrame) {
      rawRms = Number.isFinite(this.latestFrame.rms)
        ? clamp01(this.latestFrame.rms)
        : signal * 0.25;
      frameFlux = Number.isFinite(this.latestFrame.flux)
        ? clamp01(this.latestFrame.flux)
        : this.latestFlux;
      const follow = 1 - Math.exp(-dt * 5);
      this.rmsBase += (rawRms - this.rmsBase) * follow;
      this.bassBase += (this.levels.low - this.bassBase) * follow;
      this.fluxBase += (frameFlux - this.fluxBase) * follow;
    } else {
      const decay = Math.exp(-dt * 5);
      this.rmsBase *= decay;
      this.bassBase *= decay;
      this.fluxBase *= decay;
    }

    this.rms = rawRms;
    const hasSignal = fresh && (rawRms > 0.005 || signal > 0.045);
    this.quietFor = hasSignal ? 0 : this.quietFor + dt;

    const targetLight = clamp01(Math.sqrt(rawRms * 2.2 + signal * 0.35));
    this.loudness +=
      (targetLight - this.loudness) *
      (1 - Math.exp(-dt * (targetLight > this.loudness ? 13 : 7)));

    const energy = active
      ? 1.45 * Math.max(this.levels.low, this.levels.mid, this.levels.high)
      : 0;
    const targetMotion = clamp01(energy);
    this.motion +=
      (targetMotion - this.motion) *
      (1 - Math.exp(-dt * (targetMotion > this.motion ? 18 : 5)));

    let onset = 0;
    if (
      active &&
      hasSignal &&
      sensitivity > 0 &&
      this.pendingOnset > 0 &&
      this.totalTime - this.lastPeakTime >= 0.24
    ) {
      onset = clamp01(this.pendingOnset * (0.55 + 0.45 * sensitivity));
      this.lastPeakTime = this.totalTime;
    }
    this.pendingOnset = 0;

    let bpm: number | null = null;
    let beatConfidence = 0;
    let beatPhase = 0;
    let beatIndex = 0;
    let isBeat = false;
    let isDownbeat = false;

    if (active) {
      const beatOut = this.beatTracker.step(
        dt,
        Math.max(frameFlux, onset * 0.6),
        this.levels.low,
        hasSignal || this.quietFor < 0.14,
        sensitivity,
      );
      bpm = beatOut.bpm;
      beatConfidence = beatOut.confidence;
      beatPhase = beatOut.phase;
      beatIndex = beatOut.beatIndex;
      isBeat = beatOut.isBeat;
      isDownbeat = beatOut.isDownbeat;
      if (onset === 0 && beatOut.onsetStrength > 0) {
        onset = beatOut.onsetStrength;
      }
    } else {
      // Synthetic 124 BPM beat clock in demo mode
      bpm = DEMO_BPM;
      beatConfidence = 1;
      this.demoPhase += dt * (DEMO_BPM / 60);
      if (this.demoPhase >= 1) {
        this.demoPhase %= 1;
        this.demoBeatIndex = (this.demoBeatIndex + 1) % 4;
        isBeat = true;
        isDownbeat = this.demoBeatIndex === 0;
      }
      beatPhase = this.demoPhase;
      beatIndex = this.demoBeatIndex;
    }

    // Fast-attack, crisp-decay bassPunch envelope
    const punchTarget = active
      ? clamp01(
          this.levels.low * 1.35 +
            onset * 0.65 +
            (isDownbeat ? 0.25 : isBeat ? 0.12 : 0),
        )
      : isDownbeat
        ? 0.9
        : isBeat
          ? 0.6
          : 0;
    if (punchTarget > this.bassPunch) {
      this.bassPunch +=
        (punchTarget - this.bassPunch) * (1 - Math.exp(-dt * 18));
    } else {
      this.bassPunch *= Math.exp(-dt * 5.2);
    }
    this.bassPunch = clamp01(this.bassPunch);

    this.accentWait = Math.max(0, this.accentWait - dt);
    this.mesh *= Math.exp(-dt * 9);
    let accent = false;
    if (active && this.quietFor < 0.14 && onset > 0) {
      this.mesh = Math.max(this.mesh, onset);
      if ((onset >= 0.57 || isDownbeat) && this.accentWait === 0) {
        accent = true;
        this.accentWait = 1.4;
      }
    } else if (!active || this.quietFor >= 0.14) {
      this.mesh = 0;
    }

    let maxBand = 0;
    for (let i = 0; i < VIS_BAND_COUNT; i++) {
      if (this.bands[i] > maxBand) maxBand = this.bands[i];
    }
    this.ceil = Math.max(0.3, maxBand, this.ceil * Math.exp(-dt / 5));
    const denom = Math.max(0.05, this.ceil - 0.06);
    for (let i = 0; i < VIS_BAND_COUNT; i++) {
      this.norm[i] = clamp01((this.bands[i] - 0.06) / denom);
    }

    this.spectrumTimer += dt;
    if (this.spectrumTimer >= 0.065) {
      this.spectrumTimer %= 0.065;
      this.spectrumHistory[this.spectrumHead].set(this.bands);
      this.spectrumHead = (this.spectrumHead + 1) % HISTORY_ROWS;
    }

    this.levelTimer += dt;
    if (this.levelTimer >= 0.032) {
      this.levelTimer %= 0.032;
      const row = this.levelHistory[this.levelHead];
      row[0] = this.levels.low;
      row[1] = this.levels.mid;
      row[2] = this.levels.high;
      this.levelHead = (this.levelHead + 1) % WAVE_HISTORY_SAMPLES;
    }

    this.snapshot = {
      mode: this.mode,
      active,
      audible: active && this.quietFor < 0.14,
      bands: this.bands,
      norm: this.norm,
      levels: { ...this.levels },
      rms: this.rms,
      loudness: this.loudness,
      motion: this.motion,
      onset,
      accent,
      mesh: this.mesh,
      bpm,
      beatConfidence,
      beatPhase,
      beatIndex,
      isBeat,
      isDownbeat,
      bassPunch: this.bassPunch,
      revision: this.revision,
      bandAt: (t: number) => this.sampleBand(t),
    };
    return this.snapshot;
  }
}
