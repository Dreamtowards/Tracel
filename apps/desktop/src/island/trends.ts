import { currentSample, type IslandSnapshot } from "./model";
export type TrendPoint = {
  at: number;
  cpu: number | null;
  memory: number | null;
};
export const trendWindowMs = 120_000;
const valid = (value: number | null | undefined) =>
  value != null && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : null;
export function appendTrend(
  previous: TrendPoint[],
  snapshot: IslandSnapshot | null,
  now: number,
): TrendPoint[] {
  const sample = currentSample(snapshot, now),
    settings = snapshot?.collection.settings;
  const at = sample?.capturedAtMs ?? now;
  const kept = previous.filter(
    (p) => p.at >= now - trendWindowMs && p.at <= now,
  );
  if (kept.at(-1)?.at === at) return kept;
  if (kept.length && at < kept.at(-1)!.at) return kept;
  const cpu = settings?.cpu ? valid(sample?.cpuPercent) : null;
  const memory =
    settings?.ram &&
    sample?.memoryUsedBytes != null &&
    sample.memoryTotalBytes != null &&
    sample.memoryUsedBytes >= 0 &&
    sample.memoryTotalBytes > 0
      ? valid((100 * sample.memoryUsedBytes) / sample.memoryTotalBytes)
      : null;
  return [...kept, { at, cpu, memory }].slice(-120);
}
export function trendPath(
  points: TrendPoint[],
  metric: "cpu" | "memory",
  now: number,
) {
  let path = "",
    last: number | null = null;
  for (const point of points) {
    const value = point[metric];
    if (point.at < now - trendWindowMs || point.at > now || value === null) {
      last = null;
      continue;
    }
    const x = (240 * (point.at - now + trendWindowMs)) / trendWindowMs,
      y = 38 - value * 0.34;
    path += `${last === null || point.at - last > 6000 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)} `;
    last = point.at;
  }
  return path.trim();
}
