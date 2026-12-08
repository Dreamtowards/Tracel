import assert from "node:assert/strict";
import test from "node:test";
import { AudioSignalEngine, VIS_BAND_COUNT } from "../src/visualizer/audio/AudioSignalEngine";
import { mergeNumericParams } from "../src/visualizer/paramsStorage";
import { getVisualizerScene, VISUALIZER_SCENES } from "../src/visualizer/registry";

test("visualizer registry exposes scenes with valid preset schemas", () => {
  assert.ok(VISUALIZER_SCENES.length >= 2);
  const haloflux = getVisualizerScene("haloflux");
  assert.equal(haloflux.id, "haloflux");
  assert.ok(haloflux.paramSchema.length >= 50);
  const defaults = haloflux.presets[haloflux.defaultPreset].values;
  for (const field of haloflux.paramSchema) {
    assert.equal(typeof defaults[field.key], "number", `Missing default for ${field.key}`);
  }
  assert.equal(getVisualizerScene("non-existent-id").id, VISUALIZER_SCENES[0].id);
});

test("AudioSignalEngine handles demo silence, live FFT smoothing, and onset detection", () => {
  const engine = new AudioSignalEngine();
  engine.setMode("demo");
  const demoFrame = engine.step(0.016, 1.5, 100);
  assert.equal(demoFrame.active, false);
  assert.equal(demoFrame.audible, false);
  assert.equal(demoFrame.bands.length, VIS_BAND_COUNT);

  engine.setMode("system");
  const silentFrame = engine.step(0.016, 1.5, 120);
  assert.equal(silentFrame.active, true);
  assert.equal(silentFrame.audible, false);

  const bands = Array.from({ length: VIS_BAND_COUNT }, (_, i) => (i < 6 ? 0.85 : 0.3));
  engine.ingestNativeFrame(
    {
      capturedAtMs: 140,
      bands,
      levels: [0.85, 0.3, 0.3],
      rms: 0.42,
      flux: 0.65,
      error: null,
    },
    140,
  );
  const liveFrame = engine.step(0.016, 1.5, 145);
  assert.equal(liveFrame.active, true);
  assert.equal(liveFrame.audible, true);
  assert.ok(liveFrame.levels.low > 0.1);
  assert.ok(liveFrame.onset > 0);
  assert.ok(liveFrame.bandAt(0.1) >= 0 && liveFrame.bandAt(0.1) <= 1);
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
