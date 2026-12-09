export type BeatTrackerOutput = {
  bpm: number | null;
  confidence: number;
  phase: number;
  beatIndex: number;
  isBeat: boolean;
  isDownbeat: boolean;
  onsetStrength: number;
};

type OnsetRecord = {
  time: number;
  strength: number;
  kick: number;
};

const MIN_BPM = 72;
const MAX_BPM = 168;
const BIN_COUNT = MAX_BPM - MIN_BPM + 1;
const SCORE_WINDOW = 75;
const MAX_ONSETS = 28;
const MAX_ONSET_AGE_S = 8.5;
const REFRACTORY_S = 0.24;
const SILENCE_UNLOCK_S = 4.0;

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

/**
 * Pure, zero-dependency real-time beat and tempo tracker.
 * Uses adaptive kick+flux onset thresholding, folded pairwise IOI BPM
 * estimation with consensus hysteresis, and phase-locked 4/4 bar tracking.
 */
export class BeatTracker {
  private time = 0;
  private prevLow = 0;
  private scores: number[] = [];
  private onsets: OnsetRecord[] = [];
  private lastOnsetTime = -Infinity;
  private lastAudibleTime = -Infinity;
  private lastClockBeatTime = -Infinity;

  private lockedBpm: number | null = null;
  private candidateBpm: number | null = null;
  private candidateStreak = 0;
  private confidence = 0;
  private phase = 0;
  private rawSlot = 0;
  private downbeatSlot = 0;
  private slotEnergy = [0, 0, 0, 0];
  private bins = new Float32Array(BIN_COUNT);

  reset() {
    this.time = 0;
    this.prevLow = 0;
    this.scores.length = 0;
    this.onsets.length = 0;
    this.lastOnsetTime = -Infinity;
    this.lastAudibleTime = -Infinity;
    this.lastClockBeatTime = -Infinity;
    this.lockedBpm = null;
    this.candidateBpm = null;
    this.candidateStreak = 0;
    this.confidence = 0;
    this.phase = 0;
    this.rawSlot = 0;
    this.downbeatSlot = 0;
    this.slotEnergy.fill(0);
    this.bins.fill(0);
  }

  step(
    dtRaw: number,
    fluxRaw: number,
    lowRaw: number,
    audible: boolean,
    sensitivity = 1.5,
  ): BeatTrackerOutput {
    const dt = Number.isFinite(dtRaw) && dtRaw > 0 ? dtRaw : 0;
    const flux = Number.isFinite(fluxRaw) ? clamp(fluxRaw, 0, 1) : 0;
    const low = Number.isFinite(lowRaw) ? clamp(lowRaw, 0, 1) : 0;
    this.time += dt;

    if (audible) {
      this.lastAudibleTime = this.time;
    }

    const kickDelta = Math.max(0, low - this.prevLow);
    this.prevLow = low;

    const score = 0.55 * flux + 0.45 * kickDelta;
    this.scores.push(score);
    if (this.scores.length > SCORE_WINDOW) {
      this.scores.shift();
    }

    let onsetStrength = 0;
    let detectedOnset = false;

    if (audible && sensitivity > 0) {
      let sum = 0;
      for (let i = 0; i < this.scores.length; i++) sum += this.scores[i];
      const mean = sum / this.scores.length;
      let varSum = 0;
      for (let i = 0; i < this.scores.length; i++) {
        const d = this.scores[i] - mean;
        varSum += d * d;
      }
      const stdDev = Math.sqrt(varSum / this.scores.length);
      const thresholdScale = clamp(2.1 - 0.65 * sensitivity, 0.75, 2.2);
      const threshold =
        this.scores.length < 6
          ? 0.14
          : Math.max(0.08, mean + stdDev * thresholdScale);

      if (
        score > threshold &&
        this.time - this.lastOnsetTime >= REFRACTORY_S
      ) {
        detectedOnset = true;
        onsetStrength = clamp(
          0.32 + (score - threshold) * 1.9 + low * 0.25,
          0.25,
          1,
        );
        this.recordOnset(onsetStrength, low);
      }
    }

    // Silence decay and unlock
    const silenceDuration = this.time - this.lastAudibleTime;
    if (!audible && silenceDuration > 0.5) {
      this.confidence = Math.max(0, this.confidence - dt * 0.35);
    }
    if (silenceDuration >= SILENCE_UNLOCK_S) {
      this.lockedBpm = null;
      this.candidateBpm = null;
      this.candidateStreak = 0;
      this.confidence = 0;
      this.onsets.length = 0;
    }

    let isBeat = false;
    let isDownbeat = false;

    if (this.lockedBpm !== null && audible) {
      const prevPhase = this.phase;
      this.phase += dt * (this.lockedBpm / 60);

      if (detectedOnset) {
        // Measure distance to beat boundary (0 or 1)
        if (this.phase >= 0.65) {
          // Slightly early onset: snap cleanly forward to beat
          this.phase = 1.0;
        } else if (this.phase <= 0.35) {
          // Slightly late onset: pull phase gently toward 0
          this.phase = Math.max(0, this.phase * 0.75);
        }
      }

      if (this.phase >= 1) {
        this.phase %= 1;
        // Avoid double-firing if an early onset snapped just moments ago
        if (this.time - this.lastClockBeatTime >= 0.2) {
          this.lastClockBeatTime = this.time;
          this.rawSlot = (this.rawSlot + 1) % 4;
          isBeat = true;
          this.updateSlotEnergy(this.rawSlot, low);
          if (this.rawSlot === this.downbeatSlot) {
            isDownbeat = true;
          }
        }
      } else if (
        detectedOnset &&
        prevPhase < 0.35 &&
        this.time - this.lastClockBeatTime >= 0.22 &&
        onsetStrength >= 0.65
      ) {
        // Strong initial beat lock if clock hasn't fired recently
        this.lastClockBeatTime = this.time;
        this.updateSlotEnergy(this.rawSlot, low);
        isBeat = true;
        isDownbeat = this.rawSlot === this.downbeatSlot;
      }
    } else if (detectedOnset) {
      isBeat = true;
      this.rawSlot = (this.rawSlot + 1) % 4;
      this.updateSlotEnergy(this.rawSlot, low);
      isDownbeat = onsetStrength >= 0.72 || this.rawSlot === this.downbeatSlot;
      this.phase = 0;
    }

    const beatIndex = (this.rawSlot - this.downbeatSlot + 4) % 4;

    return {
      bpm: this.lockedBpm,
      confidence: this.confidence,
      phase: this.phase,
      beatIndex,
      isBeat,
      isDownbeat,
      onsetStrength,
    };
  }

  private updateSlotEnergy(slot: number, kick: number) {
    this.slotEnergy[slot] =
      this.slotEnergy[slot] === 0
        ? kick
        : this.slotEnergy[slot] * 0.78 + kick * 0.22;
    let best = this.downbeatSlot;
    for (let i = 0; i < 4; i++) {
      if (this.slotEnergy[i] > this.slotEnergy[best] * 1.12) {
        best = i;
      }
    }
    this.downbeatSlot = best;
  }

  private recordOnset(strength: number, kick: number) {
    this.lastOnsetTime = this.time;
    this.onsets.push({ time: this.time, strength, kick });

    // Prune old or excess onsets
    while (
      this.onsets.length > MAX_ONSETS ||
      (this.onsets.length > 0 &&
        this.time - this.onsets[0].time > MAX_ONSET_AGE_S)
    ) {
      this.onsets.shift();
    }

    if (this.onsets.length < 4) return;
    this.estimateBpm();
  }

  private estimateBpm() {
    this.bins.fill(0);
    const n = this.onsets.length;
    const startIdx = Math.max(0, n - 24);
    let totalWeight = 0;

    for (let i = startIdx + 1; i < n; i++) {
      const b = this.onsets[i];
      const recency = Math.exp(-(this.time - b.time) / 5.5);
      for (let j = i - 1; j >= startIdx && i - j <= 4; j--) {
        const a = this.onsets[j];
        const interval = b.time - a.time;
        if (interval <= 0.18 || interval > 3.2) continue;

        let rawBpm = 60 / interval;
        while (rawBpm > MAX_BPM) rawBpm *= 0.5;
        while (rawBpm < MIN_BPM) rawBpm *= 2;
        if (rawBpm < MIN_BPM || rawBpm > MAX_BPM) continue;

        const pairWeight =
          a.strength *
          b.strength *
          recency *
          (i - j === 1 ? 1.25 : 0.75);
        totalWeight += pairWeight;

        const centerBin = Math.round(rawBpm) - MIN_BPM;
        const lo = Math.max(0, centerBin - 4);
        const hi = Math.min(BIN_COUNT - 1, centerBin + 4);
        for (let k = lo; k <= hi; k++) {
          const diff = MIN_BPM + k - rawBpm;
          this.bins[k] += pairWeight * Math.exp(-(diff * diff) / (2 * 1.6 * 1.6));
        }
      }
    }

    if (totalWeight <= 0) return;

    let bestBin = 0;
    for (let k = 1; k < BIN_COUNT; k++) {
      if (this.bins[k] > this.bins[bestBin]) {
        bestBin = k;
      }
    }
    const bestVal = this.bins[bestBin];
    const proposed = MIN_BPM + bestBin;
    const nextConf = clamp(bestVal / (totalWeight * 0.48), 0, 1);

    if (nextConf < 0.28) return;
    this.confidence = this.confidence === 0
      ? nextConf
      : this.confidence * 0.7 + nextConf * 0.3;

    if (this.lockedBpm === null) {
      if (
        this.candidateBpm !== null &&
        Math.abs(proposed - this.candidateBpm) / this.candidateBpm <= 0.03
      ) {
        this.candidateStreak++;
      } else {
        this.candidateBpm = proposed;
        this.candidateStreak = 1;
      }
      if (this.candidateStreak >= 2 || nextConf >= 0.68) {
        this.lockedBpm = proposed;
        this.candidateStreak = 0;
        this.confidence = Math.max(this.confidence, nextConf);
      }
      return;
    }

    const drift = Math.abs(proposed - this.lockedBpm) / this.lockedBpm;
    if (drift <= 0.03) {
      this.lockedBpm = Math.round(this.lockedBpm * 0.7 + proposed * 0.3);
      this.candidateBpm = null;
      this.candidateStreak = 0;
    } else {
      if (
        this.candidateBpm !== null &&
        Math.abs(proposed - this.candidateBpm) / this.candidateBpm <= 0.03
      ) {
        this.candidateStreak++;
      } else {
        this.candidateBpm = proposed;
        this.candidateStreak = 1;
      }
      if (this.candidateStreak >= 3) {
        this.lockedBpm = proposed;
        this.candidateStreak = 0;
      }
    }
  }
}
