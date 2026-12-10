import { test } from "node:test";
import assert from "node:assert/strict";
import { adaptTimelineAnalysis, adaptTimelineView } from "../src/timelineViewAdapter";
import type { TimelineViewResponse } from "../src/native";

test("adaptTimelineView adapts aggregate Rust LoD responses into Capture and Analysis", () => {
  const response: TimelineViewResponse = {
    detailLevel: "aggregate",
    maxSampleSpanMs: 900_000,
    firstAtMs: 1_760_000_000_000,
    lastAtMs: 1_760_003_600_000,
    apps: [
      {
        id: "app:c:\\code.exe",
        name: "Code.exe",
        exe: "Code.exe",
        executablePath: "C:\\Code.exe",
      },
    ],
    gpuTracks: [{ id: "luid_1", name: "NVIDIA RTX 4080 Laptop" }],
    hasBattery: true,
    hasPower: true,
    hasAudioInput: true,
    metricMaxima: {
      ramGib: 32,
      netMibs: 48,
      diskMibs: 200,
      gpuMemGib: { luid_1: 8 },
    },
    metrics: [
      {
        startMs: 1_760_000_000_000,
        endMs: 1_760_000_900_000,
        values: {
          cpu: 25.5,
          ram: 12.0,
          gpu: 15.0,
          "gpu:luid_1:total": 15.0,
          "gpu:luid_1:dedicated": 2.5,
          "gpu:luid_1:shared": 0.5,
          audioInput: 0,
          battery: 80,
          pluggedIn: 1,
          charging: 0,
        },
        coverageSec: { cpu: 900, audioInput: 900 },
        extrema: { cpu: { min: 2, max: 98 } },
      },
    ],
    foreground: [
      {
        id: "lod:0",
        startMs: 1_760_000_000_000,
        endMs: 1_760_000_900_000,
        appId: "app:c:\\code.exe",
        windowTitle: "",
        contexts: [],
      },
    ],
    background: [
      {
        startMs: 1_760_000_000_000,
        endMs: 1_760_000_900_000,
        appId: "app:c:\\code.exe",
      },
    ],
    afk: [{ startMs: 1_760_000_600_000, endMs: 1_760_000_900_000 }],
    media: [
      {
        startMs: 1_760_000_000_000,
        endMs: 1_760_000_300_000,
        appId: "MusicApp",
        title: "Song",
        artist: "Artist",
        state: "playing",
      },
    ],
    analysis: {
      apps: [
        {
          id: "app:c:\\code.exe",
          name: "Code.exe",
          exe: "Code.exe",
          executablePath: "C:\\Code.exe",
          foregroundSec: 900,
          activeSec: 600,
          contexts: [],
        },
      ],
      metrics: {
        cpu: { average: 25.5, peak: 98, total: 22950, coverage: 900 },
        audioInput: { average: 0, peak: 0, total: 0, coverage: 900 },
        "gpu:luid_1:total": { average: 15, peak: 40, total: 13500, coverage: 900 },
      },
      activeSec: 600,
      foregroundSec: 900,
      afkSec: 300,
      switches: 4,
      media: [
        {
          startMs: 1_760_000_000_000,
          endMs: 1_760_000_300_000,
          appId: "MusicApp",
          title: "Song",
          artist: "Artist",
          state: "playing",
          durationSec: 300,
        },
      ],
    },
  };

  const bounds = { start: 0, end: 1_760_100_000 };
  const { capture, analysis } = adaptTimelineView(
    response,
    bounds,
    1_759_968_000_000,
    1_760_004_000_000,
  );

  assert.equal(capture.detailLevel, "aggregate");
  assert.equal(capture.maxSampleSpan, 900);
  assert.ok(capture.apps.map((a) => a.id).includes("MusicApp"));
  assert.deepEqual(
    capture.metricTracks?.map((t) => t.id),
    ["adapter:luid_1", "memory:luid_1", "battery", "power"],
  );
  assert.equal(capture.metrics[0].values?.audioInput, 0);
  assert.deepEqual(capture.metrics[0].extrema?.cpu, { min: 2, max: 98 });
  assert.equal(capture.afk[0].reason, "No input for 5 minutes");
  assert.deepEqual(analysis.metrics.audioInput, {
    average: 0,
    peak: 0,
    total: 0,
    coverage: 900,
  });
  assert.deepEqual(analysis.metrics.download, {
    average: null,
    peak: null,
    total: 0,
    coverage: 0,
  });
  assert.equal(analysis.switches, 4);
  assert.equal(analysis.active, 600);
});

test("adaptTimelineAnalysis populates default missing metric entries", () => {
  const stats = adaptTimelineAnalysis(
    {
      apps: [],
      metrics: {
        cpu: { average: 12.5, peak: 50, total: 125, coverage: 10 },
      },
      activeSec: 0,
      foregroundSec: 0,
      afkSec: 0,
      switches: 0,
      media: [],
    },
    ["gpu:luid_1:total"],
  );
  assert.equal(stats.metrics.cpu.average, 12.5);
  assert.deepEqual(stats.metrics["gpu:luid_1:total"], {
    average: null,
    peak: null,
    total: 0,
    coverage: 0,
  });
});
