import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSeriesSvg,
  cleanGpuName,
  computeMemoryBreakdown,
  compactCpuFrequency,
  formatBytes,
  formatCapacity,
  formatLinkSpeed,
  formatMhz,
  formatSpeed,
  gpuMemorySummary,
  groupCoreLoads,
  networkLogGauge,
  snapshotToPerformanceFallback,
  splitSpeed,
  throughputScale,
} from "../src/island/performanceModel";
import type { IslandSnapshot } from "../src/island/model";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

test("compact CPU GHz uses fresh live readings and omits unknown, stale and invalid values", () => {
  const live = {capturedAtMs: 10_000, cpuFrequencyMhz: 4164.25};
  assert.equal(compactCpuFrequency(live, 10_500), "4.2GHz");
  assert.equal(compactCpuFrequency(live, 13_000), "4.2GHz");
  assert.equal(compactCpuFrequency(live, 13_001), null);
  assert.equal(compactCpuFrequency(live, 9_999), null);
  assert.equal(compactCpuFrequency(null, 10_500), null);
  for (const value of [null, NaN, Infinity, 0, -1]) {
    assert.equal(compactCpuFrequency({...live, cpuFrequencyMhz: value}, 10_500), null);
  }
});

test("memory breakdown keeps apps + kernel = used and cache + free = available", () => {
  const cases = [
    { used: 12 * GB, total: 16 * GB, kernel: 1 * GB, cache: 9 * GB, free: 1 * GB },
    { used: 12 * GB, total: 16 * GB, kernel: 1 * GB, cache: null, free: 20 * GB },
    { used: 12 * GB, total: 16 * GB, kernel: 1 * GB, cache: 9 * GB, free: null },
    { used: 12 * GB, total: 16 * GB, kernel: 1 * GB, cache: 1 * GB, free: null },
    { used: 12 * GB, total: 16 * GB, kernel: 1 * GB, cache: null, free: 0 },
  ];
  for (const c of cases) {
    const out = computeMemoryBreakdown({
      memoryUsedBytes: c.used,
      memoryTotalBytes: c.total,
      memoryKernelBytes: c.kernel,
      memoryCacheBytes: c.cache,
      memoryFreeBytes: c.free,
    })!;
    assert.equal(out.apps + out.kernel, c.used);
    assert.equal(out.cache + out.free, c.total - c.used);
    assert.equal(out.available, c.total - c.used);
  }
  assert.equal(
    computeMemoryBreakdown({
      memoryUsedBytes: null,
      memoryTotalBytes: 16 * GB,
      memoryKernelBytes: null,
      memoryCacheBytes: null,
      memoryFreeBytes: null,
    }),
    null,
  );
});

test("groupCoreLoads merges nearby cores cleanly while preserving peaks", () => {
  const cores = Array.from({ length: 16 }, (_, i) => (i === 1 ? 90 : 10));
  const peaks = Array.from({ length: 16 }, (_, i) => (i === 1 ? 98 : 20));
  const grouped = groupCoreLoads(cores, peaks, 8);
  assert.equal(grouped.length, 8);
  assert.equal(grouped[0].load, 50);
  assert.equal(grouped[0].peak, 59);
  assert.equal(grouped[1].load, 10);
});

test("gpuMemorySummary selects shared memory for integrated GPUs and dedicated for discrete", () => {
  assert.deepEqual(
    gpuMemorySummary({
      name: "Intel(R) Iris(R) Xe Graphics",
      utilizationPercent: 12,
      temperatureC: null,
      dedicatedUsedBytes: 64 * MB,
      dedicatedTotalBytes: 128 * MB,
      sharedUsedBytes: 1.2 * GB,
      sharedTotalBytes: 8 * GB,
      engines: [],
    }),
    { integrated: true, used: 1.2 * GB, total: 8 * GB },
  );
  assert.deepEqual(
    gpuMemorySummary({
      name: "NVIDIA GeForce RTX 4070 Laptop GPU",
      utilizationPercent: 34,
      temperatureC: 58,
      dedicatedUsedBytes: 3 * GB,
      dedicatedTotalBytes: 8 * GB,
      sharedUsedBytes: 0.4 * GB,
      sharedTotalBytes: 16 * GB,
      engines: [],
    }),
    { integrated: false, used: 3 * GB, total: 8 * GB },
  );
  assert.equal(cleanGpuName("NVIDIA GeForce RTX 4070 Laptop GPU"), "RTX 4070 Laptop");
  assert.equal(cleanGpuName("Intel(R) UHD Graphics"), "UHD");
});

test("buildSeriesSvg splits on gaps, respects 60s window and supports mirror mode", () => {
  const now = 100_000;
  const history = [
    { atMs: 50_000, cpuPercent: 10, gpuPercent: null, ramPercent: null, diskReadBps: 100, diskWriteBps: 50, netRxBps: null, netTxBps: null },
    { atMs: 51_000, cpuPercent: 50, gpuPercent: null, ramPercent: null, diskReadBps: 200, diskWriteBps: 100, netRxBps: null, netTxBps: null },
    // >2.5s gap splits the polyline into two separate runs
    { atMs: 98_000, cpuPercent: 25, gpuPercent: null, ramPercent: null, diskReadBps: null, diskWriteBps: null, netRxBps: null, netTxBps: null },
    { atMs: 99_000, cpuPercent: 80, gpuPercent: null, ramPercent: null, diskReadBps: 400, diskWriteBps: 200, netRxBps: null, netTxBps: null },
  ];
  const cpuSvg = buildSeriesSvg(history, (p) => p.cpuPercent, now, 120, 40, 100, false);
  assert.equal(cpuSvg.lines.length, 2);
  assert.equal(cpuSvg.areas.length, 2);
  assert.ok(cpuSvg.lastPoint && cpuSvg.lastPoint.x > 115);

  const downSvg = buildSeriesSvg(history.slice(0, 2), (p) => p.diskWriteBps, 51_000, 100, 30, 200, true);
  assert.equal(downSvg.lines.length, 1);
  assert.ok(downSvg.areas[0].endsWith("0.0 Z"));
});

test("formatting helpers and browser snapshot fallback stay consistent and honor disabled sources", () => {
  assert.equal(formatBytes(512 * 1024), "512 KB");
  assert.equal(formatBytes(2.5 * GB), "2.5 GB");
  assert.equal(formatCapacity(4 * GB, 16 * GB), "4.0 / 16.0 GB");
  assert.equal(formatSpeed(0), "0 B/s");
  assert.equal(formatSpeed(1_500_000), "1.5 MB/s");
  assert.deepEqual(splitSpeed(250_000), ["250", "KB/s"]);
  assert.equal(formatLinkSpeed(1_000_000_000), "1.0 Gbps");
  assert.equal(formatLinkSpeed(100_000_000), "100 Mbps");
  assert.equal(formatMhz(4164.25), "4.16 GHz");
  for (const invalid of [null, undefined, NaN, Infinity, 0, -1]) {
    assert.equal(formatMhz(invalid), "—");
  }
  assert.ok((networkLogGauge(1e6) ?? 0) > 49 && (networkLogGauge(1e6) ?? 0) < 51);
  assert.equal(
    throughputScale(
      [{ atMs: 1, cpuPercent: null, gpuPercent: null, ramPercent: null, diskReadBps: 10e6, diskWriteBps: 2e6, netRxBps: null, netTxBps: null }],
      (p) => p.diskReadBps,
      (p) => p.diskWriteBps,
      1e6,
    ),
    11.5e6,
  );

  const snapshot = {
    collection: {
      settings: { enabled: false, cpu: true, ram: true },
      latest: { capturedAtMs: 10_000, cpuPercent: 45, cpuFrequencyMhz: 3801, memoryUsedBytes: 4 * GB, memoryTotalBytes: 16 * GB },
    },
  } as unknown as IslandSnapshot;
  assert.equal(snapshotToPerformanceFallback(snapshot, []), null);
  snapshot.collection.settings.enabled = true;
  const fallback = snapshotToPerformanceFallback(snapshot, [])!;
  assert.equal(fallback.cpuPercent, 45);
  assert.equal(fallback.cpuFrequencyMhz, null, "archived fixed-frequency readings must not become live GHz");
  assert.equal(fallback.diskReadBps, null);
});
