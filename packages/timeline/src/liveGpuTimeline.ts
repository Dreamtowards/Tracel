import { gpuEngineColor, gpuIdentity } from "./desktop/gpuNames";
import type { GpuObservation, SystemObservation } from "./desktop/platformTypes";
import type { Capture, MetricKey, MetricSample } from "./model";

export type LiveGpuSnapshot = Pick<SystemObservation, "capturedAtMs" | "intervalStartMs" | "gpus">;
type GpuPoint = { startMs: number; endMs: number; engines: GpuObservation["engines"] };
export type LiveGpuHistory = ReadonlyMap<string, readonly GpuPoint[]>;

const historyMs = 5 * 60_000;
const maxPoints = 150;
const maxSampleMs = 6_000;

export function updateLiveGpuHistory(previous: LiveGpuHistory, snapshot: LiveGpuSnapshot | null | undefined, adapterIds: readonly string[], now: number): LiveGpuHistory {
  if (!snapshot || !adapterIds.length) return previous.size ? new Map() : previous;
  const updated = new Map<string, readonly GpuPoint[]>();

  const { capturedAtMs: endMs, intervalStartMs } = snapshot;
  const canAppend = intervalStartMs != null && intervalStartMs < endMs && endMs - intervalStartMs <= maxSampleMs
    && endMs <= now && now - endMs < 8_000;
  let changed = false;
  for (const id of adapterIds) {
    const old = previous.get(id) ?? [];
    let points = old;
    if (points.length && (points[0].startMs < now - historyMs || points.at(-1)!.endMs > now)) {
      points = points.filter(point => point.startMs >= now - historyMs && point.endMs <= now);
    }
    const lastEnd = points.at(-1)?.endMs ?? -Infinity;
    if (canAppend && endMs > lastEnd) {
      const engines = snapshot.gpus?.find(gpu => gpuIdentity(gpu.id) === id)?.engines;
      if (engines?.length) {
        const startMs = Math.max(intervalStartMs, lastEnd);
        points = [...points.slice(-(maxPoints - 1)), { startMs, endMs, engines }];
      }
    }
    if (points.length) updated.set(id, points);
    changed ||= points !== old;
  }
  return changed || updated.size !== previous.size ? updated : previous;
}

/** Display-only metrics share the archived tracks' epoch and renderer. */
export function projectLiveGpuTimeline(history: LiveGpuHistory, data: Capture) {
  const origin = Date.parse(data.epoch);
  const metrics: MetricSample[] = [];
  const details = new Map<string, MetricKey[]>();
  const metricOverrides: NonNullable<Capture["metricOverrides"]> = {};
  for (const [id, points] of history) {
    const engines = new Map<string, string>();
    const key = (engine: string): MetricKey => `gpu:${id}:engine:${engine}`;
    for (const point of points) {
      const values: NonNullable<MetricSample["values"]> = {};
      for (const engine of point.engines) {
        if (!Number.isFinite(engine.utilizationPercent)) continue;
        engines.set(engine.id, engine.name);
        values[key(engine.id)] = engine.utilizationPercent;
      }
      metrics.push({ time: (point.startMs - origin) / 1000, end: (point.endMs - origin) / 1000, subject: { kind: "system", id: "system" }, values });
    }
    const keys = [...engines].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([engine, name]) => {
      const metric = key(engine);
      metricOverrides[metric] = { name, color: gpuEngineColor(engine), max: 100, unit: "%" };
      return metric;
    });
    details.set(id, keys);
  }
  metrics.sort((a, b) => a.time - b.time);
  return {
    details,
    data: { ...data, metrics, metricOverrides, metricMarkers: undefined, metricEnd: undefined, detailLevel: undefined, maxSampleSpan: maxSampleMs / 1000 },
  };
}
