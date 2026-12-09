import assert from "node:assert/strict";
import test from "node:test";
import { AudioSignalEngine, VIS_BAND_COUNT } from "../src/visualizer/audio/AudioSignalEngine";
import { BeatTracker } from "../src/visualizer/audio/BeatTracker";
import { mergeNumericParams } from "../src/visualizer/paramsStorage";
import { getVisualizerScene, VISUALIZER_SCENES } from "../src/visualizer/registry";
import { CameraRig } from "../src/visualizer/scenes/haloflux/cameraRig";
import type { AudioSignalFrame } from "../src/visualizer/types";

test("visualizer registry exposes scenes with valid preset schemas", () => {
  assert.ok(VISUALIZER_SCENES.length >= 2);
  const haloflux = getVisualizerScene("haloflux");
  assert.equal(haloflux.id, "haloflux");
  assert.ok(haloflux.paramSchema.length >= 53);
  assert.ok("CLUB" in haloflux.presets);
  for (const [presetName, preset] of Object.entries(haloflux.presets)) {
    for (const field of haloflux.paramSchema) {
      assert.equal(
        typeof preset.values[field.key],
        "number",
        `Missing preset value for ${presetName}.${field.key}`,
      );
    }
  }
  assert.equal(getVisualizerScene("non-existent-id").id, VISUALIZER_SCENES[0].id);
});

test("BeatTracker locks onto 120 BPM and 96 BPM impulses and resets on silence", () => {
  const tracker = new BeatTracker();
  const dt = 0.02; // 50 Hz
  let lastResult = tracker.step(dt, 0, 0, false, 1.5);

  // Feed 120 BPM impulses (every 0.50s = 25 frames) for 5 seconds
  let sawBeat = false;
  for (let frame = 0; frame < 250; frame++) {
    const isHit = frame % 25 === 0;
    const flux = isHit ? 0.72 : 0.02;
    const low = isHit ? 0.8 : 0.08;
    lastResult = tracker.step(dt, flux, low, true, 1.5);
    if (lastResult.isBeat) sawBeat = true;
  }
  assert.ok(sawBeat);
  assert.ok(lastResult.bpm !== null, "Expected BPM lock at 120 BPM");
  assert.ok(
    lastResult.bpm >= 118 && lastResult.bpm <= 122,
    `Expected BPM near 120, got ${lastResult.bpm}`,
  );
  assert.ok(lastResult.confidence > 0.3);

  // Reset and feed 96 BPM impulses (every 0.625s) with accented beat-0 downbeat
  tracker.reset();
  assert.equal(tracker.step(dt, 0, 0, false, 1.5).bpm, null);

  let downbeats = 0;
  for (let frame = 0; frame < 320; frame++) {
    const beatStep = Math.round(0.625 / dt); // ~31 frames -> 0.62s (~96.7 BPM)
    const isHit = frame % beatStep === 0;
    const barBeat = Math.floor(frame / beatStep) % 4;
    const flux = isHit ? (barBeat === 0 ? 0.9 : 0.6) : 0.02;
    const low = isHit ? (barBeat === 0 ? 0.95 : 0.5) : 0.06;
    lastResult = tracker.step(dt, flux, low, true, 1.5);
    if (lastResult.isDownbeat) downbeats++;
  }
  assert.ok(lastResult.bpm !== null, "Expected BPM lock near 96 BPM");
  assert.ok(
    lastResult.bpm >= 94 && lastResult.bpm <= 100,
    `Expected BPM near 96, got ${lastResult.bpm}`,
  );
  assert.ok(downbeats >= 1, "Expected downbeats to be detected");

  // Silence > 4.5s decays confidence and unlocks BPM
  for (let frame = 0; frame < 230; frame++) {
    lastResult = tracker.step(dt, 0, 0, false, 1.5);
  }
  assert.equal(lastResult.bpm, null);
  assert.equal(lastResult.confidence, 0);
});

test("AudioSignalEngine handles demo beat clock, live FFT smoothing, bassPunch, and onset", () => {
  const engine = new AudioSignalEngine();
  engine.setMode("demo");
  let sawDemoBeat = false;
  let demoFrame = engine.step(0.016, 1.5, 100);
  for (let i = 0; i < 40; i++) {
    demoFrame = engine.step(0.02, 1.5, 120 + i * 20);
    if (demoFrame.isBeat) sawDemoBeat = true;
  }
  assert.equal(demoFrame.active, false);
  assert.equal(demoFrame.audible, false);
  assert.equal(demoFrame.bands.length, VIS_BAND_COUNT);
  assert.equal(demoFrame.bpm, 124);
  assert.ok(sawDemoBeat);
  assert.ok(demoFrame.beatPhase >= 0 && demoFrame.beatPhase < 1);

  engine.setMode("system");
  const silentFrame = engine.step(0.016, 1.5, 1020);
  assert.equal(silentFrame.active, true);
  assert.equal(silentFrame.audible, false);
  assert.equal(silentFrame.bpm, null);

  const bands = Array.from({ length: VIS_BAND_COUNT }, (_, i) => (i < 6 ? 0.85 : 0.3));
  engine.ingestNativeFrame(
    {
      capturedAtMs: 1040,
      bands,
      levels: [0.85, 0.3, 0.3],
      rms: 0.42,
      flux: 0.65,
      error: null,
    },
    1040,
  );
  const liveFrame = engine.step(0.016, 1.5, 1045);
  assert.equal(liveFrame.active, true);
  assert.equal(liveFrame.audible, true);
  assert.ok(liveFrame.levels.low > 0.1);
  assert.ok(liveFrame.onset > 0);
  assert.ok(liveFrame.bassPunch > 0);
  assert.ok(liveFrame.bandAt(0.1) >= 0 && liveFrame.bandAt(0.1) <= 1);
  assert.equal(engine.lastSnapshot, liveFrame);
});

test("mergeNumericParams ignores invalid types and preserves baseline keys", () => {
  const base = { tempo: 1, glow: 1.1 };
  const merged = mergeNumericParams(base, {
    tempo: 2,
    glow: Number.NaN,
    injected: 99,
    bad: "string",
  });
  assert.deepEqual(merged, { tempo: 2, glow: 1.1 });
});

test("CameraRig keeps zoom smooth and clamped under rapid beat bursts", () => {
  const rig = new CameraRig();
  const W = 1280;
  const H = 720;
  const R = 560;
  const RO = 700;
  rig.build({
    W,
    H,
    DPR: 1,
    cx: W * 0.07,
    cy: H * 0.5,
    R,
    RO,
    RMAX: Math.hypot(W - W * 0.07, H / 2) + 60,
    thV: Math.asin(Math.min(1, (H / 2 + 60) / R)),
    thS: Math.asin(Math.min(1, (H / 2 + 40) / RO)),
  });

  const dummyAudio: AudioSignalFrame = {
    mode: "system",
    active: true,
    audible: true,
    bands: new Float32Array(VIS_BAND_COUNT),
    norm: new Float32Array(VIS_BAND_COUNT),
    levels: { low: 0.9, mid: 0.6, high: 0.4 },
    rms: 0.7,
    loudness: 0.85,
    motion: 0.8,
    onset: 0.95,
    accent: true,
    mesh: 0.9,
    bpm: 128,
    beatConfidence: 0.95,
    beatPhase: 0,
    beatIndex: 0,
    isBeat: true,
    isDownbeat: true,
    bassPunch: 0.9,
    revision: 1,
    bandAt: () => 0.5,
  };

  let prevZ = rig.cam.z;
  for (let i = 0; i < 120; i++) {
    rig.update(0.016, true, 1.0, dummyAudio, 1.0);
    assert.ok(rig.cam.z >= 1, `Expected cam.z >= 1, got ${rig.cam.z}`);
    assert.ok(
      Math.abs(rig.cam.z - prevZ) / prevZ < 0.04,
      `Expected smooth single-frame zoom delta < 4%, got ${prevZ} -> ${rig.cam.z}`,
    );
    const hw = W / (2 * rig.cam.z);
    const hh = H / (2 * rig.cam.z);
    assert.ok(rig.cam.x >= hw - 1e-6 && rig.cam.x <= W - hw + 1e-6);
    assert.ok(rig.cam.y >= hh - 1e-6 && rig.cam.y <= H - hh + 1e-6);
    prevZ = rig.cam.z;
  }
});
