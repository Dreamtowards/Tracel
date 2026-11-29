import { metricSamples } from "@tracel/timeline/metric-index";
import { sampleEnd, type Capture, type MetricKey, type Range } from "@tracel/timeline/model";

export function quotaStatistics(data: Capture, key: MetricKey, range: Range) {
  range={start:Math.max(data.bounds.start,range.start),end:Math.min(data.bounds.end,range.end)};
  const elapsedSeconds=Math.max(0,range.end-range.start);
  let first: number | null = null, last: number | null = null;
  let covered = 0, minimum = Infinity, maximum = -Infinity;
  for (const sample of elapsedSeconds>0?metricSamples(data, key, range):[]) {
    const value = sample.values?.[key];
    if (value == null) continue;
    first ??= value; last = value;
    minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
    covered += Math.max(0, Math.min(range.end, sampleEnd(sample, data.samplePeriod)) - Math.max(range.start, sample.time));
  }
  return { first, last, minimum: first === null ? null : minimum, maximum: first === null ? null : maximum,
    elapsedSeconds, coverage: elapsedSeconds>0?Math.min(1, covered / elapsedSeconds):0,
    change: first === null || last === null ? null : last - first,
    resets: data.metricMarkers?.filter(marker => marker.key === key && marker.kind === "confirmed" && marker.time >= range.start && marker.time < range.end).length ?? 0 };
}
