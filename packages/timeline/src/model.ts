/** All times are seconds relative to the capture epoch, never wall-clock pixels. */
export type Range = { start: number; end: number };
export type Subject = {
  kind: "system" | "process" | "application" | "device";
  id: string;
};
export type Application = {
  id: string;
  name: string;
  exe: string;
  /** Native source path, separate from the compact EXE name shown in tooltips. */
  executablePath?: string;
  color: string;
  glyph: string;
};
export type ActivityContext = Range & {
  kind: "file" | "url" | "project" | "window";
  title: string;
  value: string;
};
export type ActivityInterval = Range & {
  id: string;
  appId: string;
  windowTitle: string;
  windowId?: string;
  processInstanceId?: string;
  contexts: ActivityContext[];
};
export type AfkInterval = Range & { reason: string };
export type BackgroundLifetime = Range & { appId: string };
export type MetricKey =
  "cpu" | "ram" | "gpu" | "download" | "upload" | "read" | "write" | "audio" | "audioInput" | "cpuFrequency" | "battery" | "pluggedIn" | "charging" | `gpu:${string}` | `metric:${string}`;
export type MetricTrack = { id: string; name: string; keys: MetricKey[]; details?: MetricKey[]; subtitle?: string; after?: string };
export type MetricTrackGroup = { id: string; name: string; subtitle?: string; tracks: MetricTrack[] };
export type MetricMarker = {
  id: string;
  key: MetricKey;
  time: number;
  label: string;
  kind: "confirmed" | "projected" | "estimated" | "failure";
  icon?: "rotate" | "card";
  detail?: string;
};
export const GAP_ESTIMATE_OPACITY = 0.8;
export type MetricSample = {
  estimated?: boolean;
  /** Display-only support for a gap between observations. */
  gapEstimate?: boolean;
  /** Optional display-only curve between measured endpoints. Absent means sample-and-hold. */
  interpolation?: {kind:"linear"|"smooth";endTime:number;endValues:Partial<Record<MetricKey,number>>};
  /** Coarse display bins carry exact per-metric covered seconds and extrema. */
  coverage?: Partial<Record<MetricKey, number>>;
  extrema?: Partial<Record<MetricKey, { min: number; max: number }>>;
  time: number;
  /** Explicit support interval for irregular native samples; legacy demo uses samplePeriod. */
  end?: number;
  subject: Subject;
  values: Partial<Record<MetricKey, number | null>> | null;
};
export type MediaInterval = Range & {
  appId: string;
  title: string;
  artist: string;
  state: "playing" | "paused";
};
export type TimelineEvent = Range & {
  kind: "compile" | "download" | "sleep";
  title: string;
};
export type Capture = {
  detailLevel?: "aggregate";
  kind?: "recorded";
  source?: string;
  initialView?: Range;
  maxSampleSpan?: number;
  metricOverrides?: Partial<Record<MetricKey, Partial<MetricInfo>>>;
  /** Host-provided hardware tracks; absent in the Web demo. */
  metricTracks?: MetricTrack[];
  /** Optional business tracks replace the default Activity/system layout. */
  metricGroups?: MetricTrackGroup[];
  metricMarkers?: MetricMarker[];
  /** Optional end of measured metrics inside a view that can extend into the future. */
  metricEnd?: number;
  epoch: string;
  bounds: Range;
  apps: Application[];
  activity: ActivityInterval[];
  afk: AfkInterval[];
  background: BackgroundLifetime[];
  metrics: MetricSample[];
  media: MediaInterval[];
  events: TimelineEvent[];
  samplePeriod: number;
};
export const sampleEnd = (sample: MetricSample, period: number) => sample.end ?? sample.time + period;
/** Samples are sorted by time, but need not be dense or start at the epoch. */
export function metricSampleAt(data: Capture, time: number, key: MetricKey): MetricSample | null {
  if (data.metricEnd !== undefined && time >= data.metricEnd) return null;
  let low = 0, high = data.metrics.length;
  while (low < high) { const mid = (low + high) >>> 1; if (data.metrics[mid].time <= time) low = mid + 1; else high = mid; }
  for (let i = low - 1; i >= 0; i--) {
    const sample = data.metrics[i];
    if (sample.time < time - (data.maxSampleSpan ?? data.samplePeriod)) break;
    const value = sample.values?.[key];
      if (sampleEnd(sample,data.samplePeriod) > time && value != null && Number.isFinite(value)) return sample.interpolation
        ? {...sample,values:{...sample.values,[key]:metricDisplayValue(sample,key,time)}} : sample;
  }
  return null;
}
export function metricAt(data: Capture, time: number, key: MetricKey): number | null {
  return metricSampleAt(data, time, key)?.values?.[key] ?? null;
}
/** Smoothstep is monotone and bounded by its endpoints, with no spline overshoot. */
export function metricDisplayValue(sample: MetricSample,key:MetricKey,time:number):number|null {
  const value=sample.values?.[key]??null,target=sample.interpolation?.endValues[key];
  if(value===null || target===undefined || !Number.isFinite(target) || !sample.interpolation || sample.interpolation.endTime<=sample.time) return value;
  const t=Math.max(0,Math.min(1,(time-sample.time)/(sample.interpolation.endTime-sample.time)));
  return value+(target-value)*(sample.interpolation.kind==="smooth"?t*t*(3-2*t):t);
}
/** Exact average over one pixel/bin, keeping overview and main curve consistent. */
export function metricDisplayMean(sample:MetricSample,key:MetricKey,start:number,end:number):number|null {
  const curve=sample.interpolation,value=sample.values?.[key]??null,target=curve?.endValues[key];
  if(!curve || value===null || target===undefined || !Number.isFinite(target) || curve.endTime<=sample.time || end<=start) return value;
  const span=curve.endTime-sample.time;
  const a=Math.max(0,Math.min(1,(start-sample.time)/span)),b=Math.max(0,Math.min(1,(end-sample.time)/span));
  if(b<=a) return metricDisplayValue(sample,key,start);
  const integral=(t:number)=>curve.kind==="smooth"?t*t*t-t*t*t*t/2:t*t/2;
  return value+(target-value)*(integral(b)-integral(a))/(b-a);
}
export interface DataProvider {
  load(): Promise<Capture>;
}
export const DAY = 86400;
export const MAX_VIEW_SECONDS = 5000 * 3600;
export const overlap = (a: Range, b: Range) =>
  Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
export function clampRange(range: Range, bounds: Range): Range {
  const span = Math.min(
    MAX_VIEW_SECONDS, bounds.end - bounds.start,
    Math.max(2, range.end - range.start),
  );
  const start = Math.max(
    bounds.start,
    Math.min(bounds.end - span, range.end - range.start > MAX_VIEW_SECONDS ? range.end - span : range.start),
  );
  return { start, end: start + span };
}
/** Move a viewport without changing its duration, except when bounds are smaller. */
export function followRange(view: Range, end: number, bounds: Range): Range {
  return clampRange({ start: end - (view.end - view.start), end }, bounds);
}
export function zoomRange(
  view: Range,
  factor: number,
  anchor: number,
  bounds: Range,
) {
  const fraction = (anchor - view.start) / (view.end - view.start);
  const span = Math.max(
    2,
    Math.min(MAX_VIEW_SECONDS, bounds.end - bounds.start, (view.end - view.start) * factor),
  );
  return clampRange(
    { start: anchor - fraction * span, end: anchor + (1 - fraction) * span },
    bounds,
  );
}
export function duration(seconds: number, compact = false) {
  if (seconds >= DAY) {
    if (compact) return `${(seconds / DAY).toFixed(1).replace(/\.0$/, "")}d`;
    const days = Math.floor(seconds / DAY), hours = Math.floor(seconds % DAY / 3600), minutes = Math.floor(seconds % 3600 / 60);
    return `${days}d${hours ? ` ${hours}h` : ""}${minutes ? ` ${minutes}m` : ""}`;
  }
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600)
    return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}
export function clock(time: number, seconds = false) {
  const t = Math.floor(((time % DAY) + DAY) % DAY);
  return [
    Math.floor(t / 3600),
    Math.floor((t % 3600) / 60),
    ...(seconds ? [t % 60] : []),
  ]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
export function dateLabel(time: number) {
  return `Oct ${8 + Math.floor(time / DAY)}`;
}
export function relativeTime(targetMs: number, nowMs: number, locale = "zh-CN") {
  const diffMs = targetMs - nowMs;
  const totalSeconds = Math.floor(Math.abs(diffMs) / 1000);
  const zh = locale.startsWith("zh");
  const suffix = zh ? (diffMs < 0 ? "前" : "后") : (diffMs < 0 ? " ago" : " from now");
  if (totalSeconds < 5) return zh ? "刚刚" : "just now";
  if (totalSeconds < 60) return zh ? `${totalSeconds}秒${suffix}` : `${totalSeconds}s${suffix}`;
  if (totalSeconds < 3600) return zh ? `${Math.floor(totalSeconds / 60)}分钟${suffix}` : `${Math.floor(totalSeconds / 60)}min${suffix}`;
  if (totalSeconds < DAY) {
    const hours = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    if (zh) return mins > 0 ? `${hours}小时${mins}分钟${suffix}` : `${hours}小时${suffix}`;
    return mins > 0 ? `${hours}h ${mins}min${suffix}` : `${hours}h${suffix}`;
  }
  const days = Math.floor(totalSeconds / DAY);
  const hours = Math.floor((totalSeconds % DAY) / 3600);
  if (zh) return hours > 0 ? `${days}天${hours}小时${suffix}` : `${days}天${suffix}`;
  return hours > 0 ? `${days}d ${hours}h${suffix}` : `${days}d${suffix}`;
}
export function bytes(mb: number) {
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}
export type MetricInfo = { name: string; color: string; max: number; unit: string; boolean?: boolean };
export const metricInfo: Record<Exclude<MetricKey, `gpu:${string}` | `metric:${string}`>, MetricInfo> = {
  cpu: { name: "CPU", color: "#54bdd6", max: 100, unit: "%" },
  ram: { name: "Memory", color: "#5485df", max: 32, unit: "GB" },
  cpuFrequency: { name: "CPU frequency", color: "#9dacce", max: 6, unit: "GHz" },
  battery: { name: "Battery", color: "#83bc68", max: 100, unit: "%" },
  pluggedIn: { name: "Plugged in", color: "#d4ab72", max: 1, unit: "", boolean: true },
  charging: { name: "Charging", color: "#83bc68", max: 1, unit: "", boolean: true },
  gpu: { name: "GPU", color: "#d4ab72", max: 100, unit: "%" },
  download: { name: "Receive", color: "#d783c3", max: 32, unit: "MB/s" },
  upload: { name: "Send", color: "#d783c3", max: 32, unit: "MB/s" },
  read: { name: "Read", color: "#83bc68", max: 160, unit: "MB/s" },
  write: { name: "Write", color: "#83bc68", max: 160, unit: "MB/s" },
  audioInput: { name: "Audio input", color: "#71bcb1", max: 100, unit: "%" },
  audio: { name: "Audio", color: "#ae9bdd", max: 100, unit: "%" },
};
export function getMetricInfo(data: Capture | null | undefined, key: MetricKey) {
  return { ...(metricInfo[key as keyof typeof metricInfo] ?? { name: key, color: "#d4ab72", max: 100, unit: "%" }), ...data?.metricOverrides?.[key] };
}
