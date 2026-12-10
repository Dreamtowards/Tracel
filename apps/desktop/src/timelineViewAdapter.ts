import { metricInfo, type Capture, type MetricKey, type MetricSample, type Range } from "@tracel/timeline/model";
import type { Analysis } from "@tracel/timeline/history";
import type {
  TimelineAnalysisResponse,
  TimelineApp,
  TimelineViewResponse,
} from "./native";

const APP_PALETTE = ["#879bb7", "#a49cbe", "#b5a483", "#83a9ad", "#b591a2"];

function toApp(app: TimelineApp): Capture["apps"][number] {
  const hash = Array.from(app.id).reduce(
    (value, letter) => (value * 31 + letter.charCodeAt(0)) >>> 0,
    0,
  );
  return {
    id: app.id,
    name: app.name,
    exe: app.exe,
    ...(app.executablePath ? { executablePath: app.executablePath } : {}),
    color: APP_PALETTE[hash % APP_PALETTE.length],
    glyph: (app.name.slice(0, 1) || "?").toUpperCase(),
  };
}

function buildMetricLayout(
  gpuTracks: TimelineViewResponse["gpuTracks"],
  hasBattery: boolean,
  hasPower: boolean,
  maxima: TimelineViewResponse["metricMaxima"],
) {
  const metricOverrides: NonNullable<Capture["metricOverrides"]> = {
    ram: { max: Math.max(1, maxima.ramGib), unit: "GiB" },
    download: { max: Math.max(32, maxima.netMibs), unit: "MiB/s" },
    upload: { max: Math.max(32, maxima.netMibs), unit: "MiB/s" },
    read: { max: Math.max(160, maxima.diskMibs), unit: "MiB/s" },
    write: { max: Math.max(160, maxima.diskMibs), unit: "MiB/s" },
  };
  const metricTracks: NonNullable<Capture["metricTracks"]> = [];
  for (const gpu of gpuTracks) {
    const total = `gpu:${gpu.id}:total` as MetricKey;
    const dedicated = `gpu:${gpu.id}:dedicated` as MetricKey;
    const shared = `gpu:${gpu.id}:shared` as MetricKey;
    const memMax = Math.max(1, maxima.gpuMemGib[gpu.id] ?? 1);
    metricOverrides[total] = { name: "GPU utilization", color: "#d4ab72", max: 100, unit: "%" };
    metricOverrides[dedicated] = { name: "Dedicated GPU memory", color: "#5485df", unit: "GiB", max: memMax };
    metricOverrides[shared] = { name: "Shared GPU memory", color: "#ae9bdd", unit: "GiB", max: memMax };
    metricTracks.push(
      { id: `adapter:${gpu.id}`, name: gpu.name, keys: [total], details: [], subtitle: "GPU · expand for engines" },
      { id: `memory:${gpu.id}`, name: "GPU memory", keys: [dedicated, shared], subtitle: gpu.name },
    );
  }
  if (hasBattery) {
    metricTracks.push({ id: "battery", name: "Battery", keys: ["battery"], subtitle: "0 – 100%" });
  }
  if (hasPower) {
    metricTracks.push({
      id: "power",
      name: "Power status",
      keys: hasBattery ? ["pluggedIn", "charging"] : ["pluggedIn"],
      subtitle: "Plugged in / charging",
    });
  }
  return { metricTracks, metricOverrides };
}

export function adaptTimelineAnalysis(
  response: TimelineAnalysisResponse,
  extraMetricKeys: readonly MetricKey[] = [],
): Analysis {
  const keys = new Set<MetricKey>([
    ...(Object.keys(metricInfo) as MetricKey[]),
    ...extraMetricKeys,
    ...(Object.keys(response.metrics) as MetricKey[]),
  ]);
  const metrics = {} as Analysis["metrics"];
  for (const key of keys) {
    const found = response.metrics[key];
    metrics[key] = found
      ? {
          average: found.average,
          peak: found.peak,
          total: found.total,
          coverage: found.coverage,
        }
      : { average: null, peak: null, total: 0, coverage: 0 };
  }
  return {
    apps: response.apps.map((app) => ({
      ...toApp(app),
      foreground: app.foregroundSec,
      active: app.activeSec,
      contexts: app.contexts.map((c) => ({
        start: c.startMs / 1000,
        end: c.endMs / 1000,
        kind: c.kind as "window",
        title: c.title,
        value: c.value,
      })),
    })),
    metrics,
    active: response.activeSec,
    foreground: response.foregroundSec,
    afk: response.afkSec,
    switches: response.switches,
    media: response.media.map((m) => ({
      start: m.startMs / 1000,
      end: m.endMs / 1000,
      appId: m.appId,
      title: m.title,
      artist: m.artist,
      state: m.state,
      duration: m.durationSec,
    })),
  };
}

export function adaptTimelineView(
  response: TimelineViewResponse,
  bounds: Range,
  todayStartMs: number,
  nowMs = Date.now(),
): { capture: Capture; analysis: Analysis } {
  const aggregate = response.detailLevel === "aggregate";
  const appsMap = new Map<string, Capture["apps"][number]>();
  for (const app of response.apps) {
    appsMap.set(app.id, toApp(app));
  }
  for (const m of response.media) {
    if (!appsMap.has(m.appId)) {
      appsMap.set(m.appId, {
        id: m.appId,
        name: m.appId,
        exe: "",
        color: "#9b9db2",
        glyph: "♫",
      });
    }
  }

  const { metricTracks, metricOverrides } = buildMetricLayout(
    response.gpuTracks,
    response.hasBattery,
    response.hasPower,
    response.metricMaxima,
  );

  const metrics: MetricSample[] = response.metrics.map((bucket) => ({
    time: bucket.startMs / 1000,
    end: bucket.endMs / 1000,
    subject: { kind: "system", id: "system" },
    values: bucket.values,
    ...(bucket.coverageSec ? { coverage: bucket.coverageSec } : {}),
    ...(bucket.extrema ? { extrema: bucket.extrema } : {}),
  }));

  const latest = response.lastAtMs ?? 0;
  const edge =
    (latest >= todayStartMs ? latest / 1000 : Math.floor(nowMs / 2000) * 2) + 120;

  const capture: Capture = {
    kind: "recorded",
    epoch: new Date(0).toISOString(),
    bounds,
    initialView: { start: Math.max(bounds.start, edge - 3600), end: edge },
    source: aggregate
      ? "Tracel recorded history · aggregated display"
      : "Tracel recorded history",
    samplePeriod: 2,
    maxSampleSpan: Math.max(6, response.maxSampleSpanMs / 1000),
    ...(aggregate ? { detailLevel: "aggregate" as const } : {}),
    apps: [...appsMap.values()],
    metricTracks,
    metricOverrides,
    metrics,
    activity: response.foreground.map((bar) => ({
      id: bar.id,
      start: bar.startMs / 1000,
      end: bar.endMs / 1000,
      appId: bar.appId,
      windowTitle: bar.windowTitle,
      ...(bar.windowId != null ? { windowId: bar.windowId } : {}),
      ...(bar.processInstanceId != null
        ? { processInstanceId: bar.processInstanceId }
        : {}),
      contexts: bar.contexts.map((c) => ({
        start: c.startMs / 1000,
        end: c.endMs / 1000,
        kind: c.kind as "window",
        title: c.title,
        value: c.value,
      })),
    })),
    background: response.background.map((bar) => ({
      start: bar.startMs / 1000,
      end: bar.endMs / 1000,
      appId: bar.appId,
    })),
    afk: response.afk.map((span) => ({
      start: span.startMs / 1000,
      end: span.endMs / 1000,
      reason: "No input for 5 minutes",
    })),
    media: response.media.map((m) => ({
      start: m.startMs / 1000,
      end: m.endMs / 1000,
      appId: m.appId,
      title: m.title,
      artist: m.artist,
      state: m.state,
    })),
    events: [],
  };

  const extraKeys = Object.keys(metricOverrides) as MetricKey[];
  const analysis = adaptTimelineAnalysis(response.analysis, extraKeys);
  return { capture, analysis };
}
