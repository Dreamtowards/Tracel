import { sampleEnd, metricDisplayMean, getMetricInfo, clampRange, type Capture, type Range, type MetricKey } from "./model";
import { metricSamples } from "./metricIndex";
import type { HistoryCpuBucket } from "./history";
import { addDaysToDateKey, dateKeyToUtcDayNumber, dayOfWeekForDateKey, getLocalTimeZone, localDayStart, localDayStartMs, utcDayNumberToDateKey, utcMsToDateKey } from "./timeZone";

/** The stroke and area share the same boundary; missing intervals break both paths. */
export function historyOverviewGeometry(cpu: HistoryCpuBucket[], bounds: Range) {
  const x = (seconds: number) => (seconds - bounds.start) / (bounds.end - bounds.start) * 1400;
  const outline: string[] = [], area: string[] = [];
  const points: { x: number; y: number }[] = [];
  let run: string[] = [], first = 0, last = 0, lastY = 0, previousEnd = -Infinity;
  const finish = () => {
    if (!run.length) return;
    if (last - first < 2) {
      points.push({ x: (first + last) / 2, y: lastY });
      run = [];
      return;
    }
    const line = `${run.join(" ")} L${last},${lastY}`;
    outline.push(line);
    area.push(`${line} L${last},42 L${first},42 Z`);
    run = [];
  };
  for (const bucket of cpu) {
    const start = Math.max(bounds.start, bucket.startMs / 1000), end = Math.min(bounds.end, bucket.endMs / 1000);
    if (start >= end || !Number.isFinite(bucket.value)) continue;
    const y = 40 - Math.max(0, Math.min(100, bucket.value)) / 100 * 36;
    if (start > previousEnd + .001) finish();
    if (!run.length) {
      first = x(start);
      run.push(`M${first},${y}`);
    }
    run.push(`L${x((start + end) / 2)},${y}`);
    last = x(end);
    lastY = y;
    previousEnd = end;
    // Connect adjacent means directly rather than drawing peak-to-baseline spikes.
  }
  finish();
  return { line: outline.join(" "), area: area.join(" "), points };
}

/** Downsample each contiguous run independently: never filter gaps before building a path. */
export function overviewPath(data: Capture): string {
  const commands: string[] = [];
  let connected = false;
  let previousEnd = -Infinity;
  // Native rates and gauges use separate intervals: a RAM-only interval is not a CPU gap.
  const samples = data.kind === "recorded" ? data.metrics.filter((sample) => sample.values?.cpu != null) : data.metrics;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    const value = sample.values?.cpu;
    if (value == null || !Number.isFinite(value)) {
      connected = false;
      continue;
    }
    if (sample.time > previousEnd + 0.001) connected = false;
    const lastInRun = !samples[i + 1]?.values || samples[i + 1].time > sampleEnd(sample,data.samplePeriod) + 0.001;
    if (!connected || i % 6 === 0 || lastInRun) {
      commands.push(
        `${connected ? "L" : "M"}${((sample.time - data.bounds.start) / (data.bounds.end - data.bounds.start)) * 1400},${30 - (value / 100) * 27}`,
      );
      connected = true;
    }
    previousEnd = sampleEnd(sample,data.samplePeriod);
  }
  return commands.join(" ");
}

/** Bounded, duration-weighted overview for any numeric metric. Gaps split runs. */
export function metricOverviewGeometry(data: Capture, key: MetricKey, resolution = 600, bounds = data.bounds) {
  const max = getMetricInfo(data, key).max;
  const step = (bounds.end - bounds.start) / Math.max(1, resolution);
  const bins: HistoryCpuBucket[] = [];
  const estimatedSpans: Range[] = [];
  let bin: { index: number; start: number; end: number; total: number; weight: number } | null = null;
  const flush = () => {
    if (bin) bins.push({ startMs: bin.start * 1000, endMs: bin.end * 1000, value: bin.total / bin.weight / max * 100 });
    bin = null;
  };
  for (const sample of metricSamples(data, key, bounds)) {
    const value = sample.values?.[key];
    if (value == null || !Number.isFinite(value)) continue;
    let start = Math.max(bounds.start, sample.time);
    const end = Math.min(bounds.end, sampleEnd(sample, data.samplePeriod));
    if (sample.gapEstimate && end > start) {
      const preceding = estimatedSpans.at(-1);
      if (preceding && start <= preceding.end) preceding.end = Math.max(preceding.end, end);
      else estimatedSpans.push({ start, end });
    }
    let index = Math.floor((start - bounds.start) / step);
    while (start < end) {
      const right = Math.min(end, bounds.start + (index + 1) * step);
      if (right <= start) { index++; continue; }
      if (bin && (bin.index !== index || start > bin.end + .001)) flush();
      if (!bin) bin = { index, start, end: right, total: 0, weight: 0 };
        bin.total += (metricDisplayMean(sample,key,start,right)??value) * (right - start); bin.weight += right - start; bin.end = right;
      start = right;
      index++;
    }
  }
  flush();
  return { ...historyOverviewGeometry(bins, bounds), estimatedSpans };
}

/** Zoom the overview independently while keeping its selected main viewport visible. */
export function constrainOverviewRange(context: Range, view: Range, bounds: Range): Range {
  const main = clampRange(view, bounds), next = clampRange(context, bounds);
  const span = Math.max(next.end - next.start, main.end - main.start);
  const start = Math.min(main.start, Math.max(next.start, main.end - span));
  const result = clampRange({ start, end: start + span }, bounds);
  return context.start === result.start && context.end === result.end ? context : result;
}

export const compactCalendarDate = (date: Date, timeZone?: string) =>
  utcMsToDateKey(date.getTime(), timeZone).slice(5).replace("-", ".");

/** Local calendar boundaries follow the same wall clock as the main timeline. */
export function overviewCalendarTicks(epoch: string, bounds: Range, width: number, timeZone = getLocalTimeZone()) {
  const ticks: { time: number; position: number; week: boolean }[] = [];
  const labels: { time: number; position: number }[] = [];
  const origin = Date.parse(epoch), start = origin + bounds.start * 1000, end = origin + bounds.end * 1000;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || width <= 0) return { ticks, labels };
  const pixelsPerDay = width * 86400000 / (end - start);
  // Keep wide archives bounded, retaining weekly boundaries when days become sub-pixel.
  const gridDays = pixelsPerDay >= 3 ? 1 : 7 * Math.max(1, Math.ceil(3 / (7 * pixelsPerDay)));
  const labelDays = [1, 2, 3, 7, 14, 28].find(days => days * pixelsPerDay >= 72)
    ?? 7 * Math.ceil(72 / (7 * pixelsPerDay));
  let day = utcMsToDateKey(start, timeZone);
  if (localDayStartMs(day, timeZone) < start) day = addDaysToDateKey(day, 1);
  if (gridDays > 1) day = addDaysToDateKey(day, (8 - dayOfWeekForDateKey(day)) % 7);
  let ordinal = dateKeyToUtcDayNumber(day);
  let lastTick = -Infinity;
  for (let boundary = localDayStart(day, timeZone); boundary.ms < end;
    ordinal += gridDays, day = utcDayNumberToDateKey(ordinal), boundary = localDayStart(day, timeZone)) {
    const at = boundary.ms;
    if (at <= lastTick || boundary.actualDateKey !== day) continue;
    lastTick = at;
    const time = (at - origin) / 1000, position = (at - start) / (end - start);
    // Multiples of seven are anchored to Monday (1970-01-05), independent of panning.
    ticks.push({ time, position, week: (ordinal - 4) % 7 === 0 });
    if ((ordinal - (labelDays % 7 === 0 ? 4 : 0)) % labelDays === 0
      && (!labels.length || (position - labels[labels.length - 1].position) * width >= 64)) labels.push({ time, position });
  }
  if (!labels.length || labels[0].position * width >= 72) labels.unshift({ time: bounds.start, position: 0 });
  return { ticks, labels };
}
