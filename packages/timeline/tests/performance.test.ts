import { test } from "node:test";
import assert from "node:assert/strict";
import { inheritMetricIndex, metricSamples, metricSeries } from "../src/metricIndex";
import { frameQueue } from "../src/frameQueue";
import { intervalIndex } from "../src/intervalIndex";
import { backgroundTracks } from "../src/backgroundTracks";
import { projectLiveGpuTimeline, updateLiveGpuHistory, type LiveGpuHistory } from "../src/liveGpuTimeline";
import { analyze } from "../src/analytics";
import { getMetricInfo, metricAt, sampleEnd, type Capture, type MetricKey, type MetricSample } from "../src/model";

function capture(metrics: MetricSample[], samplePeriod = 2): Capture {
  return { epoch: "2026-10-18T00:00:00Z", bounds: { start: 0, end: 86400 }, samplePeriod,
    apps: [], activity: [], background: [], afk: [], media: [], events: [], metrics };
}
const sample = (time: number, end: number | undefined, values: MetricSample["values"]): MetricSample =>
  ({ time, end, values, subject: { kind: "system", id: "system" } });

test("Apps preview and expanded rows share a bounded list ranked by presence duration", () => {
  const apps = Array.from({ length: 3001 }, (_, index) => ({
    id: `app-${index}`, name: `Editor ${index}`, exe: `Editor${index}.exe`, color: "#aabbcc", glyph: "E",
  }));
  const lifetimes = apps.slice(0, -1).map((app, index) => ({ appId: app.id, start: 0, end: index + 1 }));
  lifetimes.push({ appId: apps[0].id, start: 4000, end: 8000 });
  const shown = backgroundTracks(apps, lifetimes);
  assert.equal(shown.total, 3000);
  assert.deepEqual(shown.apps, [apps[0], ...apps.slice(-50, -1).reverse()]);
  assert.deepEqual([...shown.intervals.keys()], shown.apps.map(app => app.id));
  assert.equal(shown.intervals.get(apps[0].id)?.at(3999), undefined);
  assert.equal(shown.intervals.get(apps[0].id)?.at(4000), lifetimes.at(-1));
  const fits = backgroundTracks(apps, lifetimes.slice(0, 50));
  assert.equal(fits.total, fits.apps.length);
  assert.equal(fits.apps.length, 50);
});

function gpuSnapshot(capturedAtMs: number, intervalStartMs: number | null, utilizationPercent: number) {
  return { capturedAtMs, intervalStartMs, gpus: [{
    id: "GPU-A", name: "GPU A", utilizationPercent, dedicatedUsedBytes: null, sharedUsedBytes: null,
    engines: [{ id: "0", name: "3D #0", utilizationPercent }, { id: "1", name: "Copy #1", utilizationPercent: 18 }],
  }] };
}

test("live GPU tracks align to the archive axis, preserve gaps and leave archived metrics untouched", () => {
  const archived: Capture = { ...capture([]), metricEnd: 1, detailLevel: "aggregate" };
  const origin = Date.parse(archived.epoch);
  const first = gpuSnapshot(origin + 2000, origin, 0);
  const duplicate = updateLiveGpuHistory(new Map(), first, ["gpu-a"], origin + 2000);
  assert.equal(updateLiveGpuHistory(duplicate, first, ["gpu-a"], origin + 2100), duplicate);
  const warmup = gpuSnapshot(origin + 6000, null, 99);
  const gap = updateLiveGpuHistory(duplicate, warmup, ["gpu-a"], origin + 6000);
  assert.equal(gap, duplicate);
  const second = gpuSnapshot(origin + 8000, origin + 6000, 36);
  const history = updateLiveGpuHistory(gap, second, ["gpu-a"], origin + 8000);
  const live = projectLiveGpuTimeline(history, archived);
  const key = "gpu:gpu-a:engine:0";
  assert.deepEqual(live.details.get("gpu-a"), [key, "gpu:gpu-a:engine:1"]);
  assert.equal(getMetricInfo(live.data, key).name, "3D #0");
  assert.equal(getMetricInfo(live.data, key).color, "#54bdd6");
  assert.equal(getMetricInfo(live.data, "gpu:gpu-a:engine:1").color, "#ae9bdd");
  assert.equal(metricAt(live.data, 1, key), 0);
  assert.equal(metricAt(live.data, 5, key), null);
  assert.equal(metricAt(live.data, 7, key), 36);
  assert.equal(metricAt(archived, 7, key), null);
  assert.deepEqual(archived.metrics, []);
});

test("live GPU buffers reject stale and future samples, stay bounded, and clear on collapse", () => {
  const empty: LiveGpuHistory = new Map();
  const first = gpuSnapshot(2000, 0, 22);
  assert.equal(updateLiveGpuHistory(empty, first, ["gpu-a"], 10_000), empty);
  assert.equal(updateLiveGpuHistory(empty, first, ["gpu-a"], 1999), empty);
  assert.equal(updateLiveGpuHistory(empty, first, ["gpu-b"], 2000), empty);
  let history = empty;
  for (let end = 1000; end <= 200_000; end += 1000) {
    history = updateLiveGpuHistory(history, gpuSnapshot(end, end - 1000, 12), ["gpu-a"], end);
  }
  assert.equal(history.get("gpu-a")?.length, 150);
  const latest = gpuSnapshot(200_000, 199_000, 12);
  const collapsed = updateLiveGpuHistory(history, latest, [], 200_000);
  assert.equal(collapsed.size, 0);
  assert.equal(updateLiveGpuHistory(collapsed, latest, ["gpu-a"], 200_000).get("gpu-a")?.length, 1);
  assert.equal(updateLiveGpuHistory(history, latest, ["gpu-a"], 501_000).size, 0);
});

test("interval lookup keeps overlapping activities and matches half-open painting and hover", () => {
  const intervals = [{ start: 0, end: 30 }, { start: 2, end: 8 }, { start: 12, end: 19 },
    { start: 12, end: 15 }, { start: 30, end: 35 }, { start: 40, end: 50 }];
  const index = intervalIndex(intervals);
  for (let start = 0; start <= 50; start++) {
    const end = start + 4;
    assert.deepEqual([...index.between({ start, end })], intervals.filter(item => item.start < end && item.end > start));
    assert.equal(index.at(start), intervals.find(item => item.start <= start && item.end > start));
  }
});

test("metric index preserves half-open boundaries, long overlapping intervals, duplicate times, zeros and gaps", () => {
  const data = capture([
    sample(0, 100, { cpu: 0 }), sample(1, 2, { ram: 3 }),
    sample(20, 21, { cpu: null }), sample(20, 25, { cpu: 70 }),
    sample(20, 30, { ram: 8 }), sample(31, 32, { cpu: NaN }),
    sample(99, undefined, { cpu: 100 }), sample(110, 111, { cpu: Infinity }),
  ]);
  for (const range of [{ start: 20, end: 21 }, { start: 25, end: 31 }, { start: 100, end: 101 }, { start: 101, end: 109 }]) {
    for (const key of ["cpu", "ram", "audio"] as MetricKey[]) {
      const expected = data.metrics.filter(s => s.time < range.end && sampleEnd(s, data.samplePeriod) > range.start
        && s.values?.[key] != null && Number.isFinite(s.values[key]));
      assert.deepEqual([...metricSamples(data, key, range)], expected);
    }
  }
  assert.equal(analyze(data, { start: 25, end: 31 }).metrics.cpu.average, 0);
  assert.equal(analyze(data, { start: 101, end: 109 }).metrics.cpu.coverage, 0);
  assert.equal(metricSeries(data), metricSeries({ ...data }));
  const changed = { ...data, metrics: [...data.metrics, sample(120, 122, { cpu: 42 })] };
  assert.notEqual(metricSeries(data), metricSeries(changed));
  assert.equal(analyze(changed, { start: 120, end: 122 }).metrics.cpu.average, 42);
});

test("indexed metrics match a linear oracle across irregular supports and many range queries", () => {
  let seed = 7;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const data = capture(Array.from({ length: 6000 }, (_, i) => sample(Math.floor(i / 2), Math.floor(i / 2) + 1 + random() * 20,
    i % 5 ? { cpu: i % 17 ? random() * 100 : 0 } : { ram: random() * 32 })));
  for (let i = 0; i < 100; i++) {
    const start = random() * 3000, range = { start, end: start + 1 + random() * 70 };
    const stats = analyze(data, range);
    for (const key of ["cpu", "ram"] as const) {
      let integral = 0, coverage = 0, peak = 0;
      for (const s of data.metrics) {
        const value = s.values?.[key];
        if (value == null || !Number.isFinite(value)) continue;
        const weight = Math.max(0, Math.min(sampleEnd(s, data.samplePeriod), range.end) - Math.max(s.time, range.start));
        if (!weight) continue;
        integral += weight * value; coverage += weight; peak = Math.max(peak, value);
      }
      assert.deepEqual(stats.metrics[key], { total: integral, coverage, peak: coverage ? peak : null, average: coverage ? integral / coverage : null });
    }
  }
});

test("frame queue coalesces input, flushes the final endpoint and cancels stale work", () => {
  let next = 0;
  const scheduled = new Map<number, FrameRequestCallback>();
  const queue = frameQueue(callback => { scheduled.set(++next, callback); return next; }, id => { scheduled.delete(id); });
  const result: number[] = [];
  for (let i = 0; i < 100; i++) queue.schedule(() => result.push(i));
  assert.equal(scheduled.size, 1);
  [...scheduled.values()][0](0);
  assert.deepEqual(result, [99]);
  queue.schedule(() => result.push(100));
  queue.flush();
  queue.flush();
  assert.deepEqual(result, [99, 100]);
  assert.equal(scheduled.size, 0);
  queue.schedule(() => result.push(-1));
  queue.clear();
  queue.flush();
  assert.deepEqual(result, [99, 100]);
});

test("successor metric indexes handle replaced tails, internal removals and overlapping inserted samples without mutating the source", () => {
  const original = capture([sample(0, 100, { cpu: 10 }), sample(10, 12, { cpu: 20, ram: 8 }), sample(20, 22, { cpu: 30 })]);
  const oldIndex = metricSeries(original);
  const oldStats = analyze(original, { start: 0, end: 50 });
  for (const removed of [new Set([original.metrics[2]]), new Set([original.metrics[1]]), new Set<typeof original.metrics[number]>()]) {
    const added = [sample(5, 90, { cpu: 70 }), sample(25, 27, { ram: 9 })];
    const next = { ...original, metrics: original.metrics.filter(s => !removed.has(s)).concat(added).sort((a, b) => a.time - b.time) };
    const full = { ...next, metrics: [...next.metrics] };
    inheritMetricIndex(original, next, removed, added);
    for (const range of [{ start: 15, end: 21 }, { start: 60, end: 80 }, { start: 22, end: 27 }])
      assert.deepEqual(analyze(next, range), analyze(full, range));
    assert.equal(metricSeries(original), oldIndex);
    assert.deepEqual(analyze(original, { start: 0, end: 50 }), oldStats);
  }
});
