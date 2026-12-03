import type { IslandSnapshot } from "./model";

export type PerformanceView =
  | "overview"
  | "cpu"
  | "gpu"
  | "memory"
  | "disk"
  | "network";

export type PerformanceProcess = {
  name: string;
  executable: string | null;
  pid: number;
  cpuPercent: number;
  memoryBytes: number;
  ioBytesPerSec: number;
};

export type PerformanceVolume = {
  letter: string;
  usedBytes: number;
  totalBytes: number;
};

export type PerformanceGpuEngine = {
  name: string;
  utilizationPercent: number;
};

export type PerformanceGpu = {
  name: string;
  utilizationPercent: number | null;
  temperatureC: number | null;
  dedicatedUsedBytes: number | null;
  dedicatedTotalBytes: number | null;
  sharedUsedBytes: number | null;
  sharedTotalBytes: number | null;
  engines: PerformanceGpuEngine[];
};

export type PerformanceHistoryPoint = {
  atMs: number;
  cpuPercent: number | null;
  gpuPercent: number | null;
  ramPercent: number | null;
  diskReadBps: number | null;
  diskWriteBps: number | null;
  netRxBps: number | null;
  netTxBps: number | null;
};

export type PerformanceSnapshot = {
  capturedAtMs: number;
  cpuPercent: number | null;
  cpuKernelPercent: number | null;
  cpuFrequencyMhz: number | null;
  logicalCores: number;
  cores: number[];
  corePeaks: number[];
  memoryUsedBytes: number | null;
  memoryTotalBytes: number | null;
  memoryCacheBytes: number | null;
  memoryKernelBytes: number | null;
  memoryFreeBytes: number | null;
  gpu: PerformanceGpu | null;
  diskReadBps: number | null;
  diskWriteBps: number | null;
  diskActivePercent: number | null;
  volumes: PerformanceVolume[];
  netRxBps: number | null;
  netTxBps: number | null;
  netLinkSpeedBps: number | null;
  netTotalRxBytes: number | null;
  netTotalTxBytes: number | null;
  byCpu: PerformanceProcess[];
  byMemory: PerformanceProcess[];
  byIo: PerformanceProcess[];
  history: PerformanceHistoryPoint[];
};

const GB = 1024 ** 3;
const MB = 1024 ** 2;
export const HISTORY_WINDOW_MS = 60_000;

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes >= 1024 * GB) return `${(bytes / (1024 * GB)).toFixed(1)} TB`;
  if (bytes >= GB) {
    const val = bytes / GB;
    return val >= 100 ? `${val.toFixed(0)} GB` : `${val.toFixed(1)} GB`;
  }
  if (bytes >= MB) return `${(bytes / MB).toFixed(0)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function formatCapacity(
  used: number | null | undefined,
  total: number | null | undefined,
): string {
  if (
    used == null ||
    total == null ||
    !Number.isFinite(used) ||
    !Number.isFinite(total) ||
    total <= 0
  ) {
    return "—";
  }
  const u = used / GB;
  const t = total / GB;
  return t >= 100
    ? `${u.toFixed(0)} / ${t.toFixed(0)} GB`
    : `${u.toFixed(1)} / ${t.toFixed(1)} GB`;
}

export function formatSpeed(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps) || bps < 0) return "—";
  for (const [unit, factor] of [
    ["GB/s", 1e9],
    ["MB/s", 1e6],
    ["KB/s", 1e3],
  ] as const) {
    if (bps >= factor) {
      const val = bps / factor;
      return val >= 100 ? `${val.toFixed(0)} ${unit}` : `${val.toFixed(1)} ${unit}`;
    }
  }
  return `${Math.round(bps)} B/s`;
}

export function splitSpeed(bps: number | null | undefined): [string, string] {
  const formatted = formatSpeed(bps);
  const space = formatted.indexOf(" ");
  if (space < 0) return [formatted, ""];
  return [formatted.slice(0, space), formatted.slice(space + 1)];
}

export function formatLinkSpeed(bitsPerSec: number | null | undefined): string {
  if (bitsPerSec == null || !Number.isFinite(bitsPerSec) || bitsPerSec <= 0)
    return "—";
  if (bitsPerSec >= 1_000_000_000)
    return `${(bitsPerSec / 1e9).toFixed(1)} Gbps`;
  return `${Math.round(bitsPerSec / 1e6)} Mbps`;
}

export function formatMhz(mhz: number | null | undefined): string {
  if (mhz == null || !Number.isFinite(mhz) || mhz <= 0) return "—";
  return `${(mhz / 1000).toFixed(2)} GHz`;
}

export type CpuFrequencySnapshot = { capturedAtMs: number; cpuFrequencyMhz: number | null };

export function compactCpuFrequency(sample: CpuFrequencySnapshot | null, now: number): string | null {
  if (!sample || now < sample.capturedAtMs || now - sample.capturedAtMs > 3000) return null;
  const mhz = sample.cpuFrequencyMhz;
  if (mhz == null || !Number.isFinite(mhz) || mhz <= 0) return null;
  return `${Number((mhz / 1000).toFixed(1))}GHz`;
}

export function formatPercent(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value < 0 || value > 100)
    return "—";
  return `${Math.round(value)}%`;
}

export function cleanGpuName(name: string | null | undefined): string {
  if (!name || !name.trim()) return "未知显卡";
  return name
    .replace(/\(R\)|\(TM\)/gi, "")
    .replace(/\bNVIDIA\s+/gi, "")
    .replace(/\bGeForce\s+/gi, "")
    .replace(/\bAMD\s+/gi, "")
    .replace(/\bIntel\s+/gi, "")
    .replace(/\s+(?:Graphics|GPU)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function gpuMemorySummary(gpu: PerformanceGpu | null | undefined) {
  if (!gpu) {
    return {
      integrated: false,
      used: null as number | null,
      total: null as number | null,
    };
  }
  const hasDedicated =
    gpu.dedicatedTotalBytes != null && gpu.dedicatedTotalBytes >= 512 * MB;
  const integrated = gpu.sharedTotalBytes != null && !hasDedicated;
  return {
    integrated,
    used: integrated ? gpu.sharedUsedBytes : gpu.dedicatedUsedBytes,
    total: integrated ? gpu.sharedTotalBytes : gpu.dedicatedTotalBytes,
  };
}

export type MemoryBreakdown = {
  apps: number;
  kernel: number;
  cache: number;
  free: number;
  available: number;
  used: number;
  total: number;
};

export function computeMemoryBreakdown(
  p: Pick<
    PerformanceSnapshot,
    | "memoryUsedBytes"
    | "memoryTotalBytes"
    | "memoryKernelBytes"
    | "memoryCacheBytes"
    | "memoryFreeBytes"
  >,
): MemoryBreakdown | null {
  const used = p.memoryUsedBytes;
  const total = p.memoryTotalBytes;
  if (
    used == null ||
    total == null ||
    !Number.isFinite(used) ||
    !Number.isFinite(total) ||
    total <= 0
  ) {
    return null;
  }
  const clampedUsed = Math.min(Math.max(0, used), total);
  const kernel = Math.min(Math.max(0, p.memoryKernelBytes ?? 0), clampedUsed);
  const apps = clampedUsed - kernel;
  const available = total - clampedUsed;
  let cache = 0;
  let free = available;
  if (p.memoryFreeBytes != null && Number.isFinite(p.memoryFreeBytes)) {
    free = Math.min(Math.max(0, p.memoryFreeBytes), available);
    cache = available - free;
  } else if (p.memoryCacheBytes != null && Number.isFinite(p.memoryCacheBytes)) {
    cache = Math.min(Math.max(0, p.memoryCacheBytes), available);
    free = available - cache;
  }
  return {
    apps,
    kernel,
    cache,
    free,
    available,
    used: clampedUsed,
    total,
  };
}

export function groupCoreLoads(
  cores: readonly number[],
  peaks: readonly number[],
  maxCols: number,
): { load: number; peak: number }[] {
  if (!cores.length) return [];
  const step = Math.max(1, Math.ceil(cores.length / Math.max(1, maxCols)));
  const result: { load: number; peak: number }[] = [];
  for (let i = 0; i < cores.length; i += step) {
    const slice = cores.slice(i, i + step);
    const peakSlice = peaks.slice(i, i + step);
    const avgLoad = slice.reduce((acc, v) => acc + v, 0) / slice.length;
    const avgPeak = peakSlice.length
      ? peakSlice.reduce((acc, v) => acc + v, 0) / peakSlice.length
      : avgLoad;
    result.push({
      load: Math.max(0, Math.min(100, avgLoad)),
      peak: Math.max(0, Math.min(100, Math.max(avgLoad, avgPeak))),
    });
  }
  return result;
}

export function historyPeak(
  history: readonly PerformanceHistoryPoint[],
  pick: (point: PerformanceHistoryPoint) => number | null,
): number | null {
  let max: number | null = null;
  for (const point of history) {
    const val = pick(point);
    if (val != null && Number.isFinite(val)) {
      max = max === null ? val : Math.max(max, val);
    }
  }
  return max;
}

export function throughputScale(
  history: readonly PerformanceHistoryPoint[],
  pickA: (point: PerformanceHistoryPoint) => number | null,
  pickB: (point: PerformanceHistoryPoint) => number | null,
  floor: number,
): number {
  const a = historyPeak(history, pickA) ?? 0;
  const b = historyPeak(history, pickB) ?? 0;
  return Math.max(floor, Math.max(a, b) * 1.15);
}

export type SvgSeriesResult = {
  lines: string[];
  areas: string[];
  lastPoint: { x: number; y: number } | null;
};

export function buildSeriesSvg(
  history: readonly PerformanceHistoryPoint[],
  pick: (point: PerformanceHistoryPoint) => number | null,
  nowMs: number,
  width: number,
  height: number,
  maxValue: number,
  down = false,
): SvgSeriesResult {
  if (!history.length || maxValue <= 0 || width <= 0 || height <= 0) {
    return { lines: [], areas: [], lastPoint: null };
  }
  const latestAt = Math.max(nowMs, history[history.length - 1].atMs);
  const runs: { x: number; y: number }[][] = [];
  let currentRun: { x: number; y: number }[] = [];
  let lastAt: number | null = null;

  for (const point of history) {
    const age = latestAt - point.atMs;
    if (age < 0 || age > HISTORY_WINDOW_MS) {
      if (currentRun.length) {
        runs.push(currentRun);
        currentRun = [];
      }
      lastAt = null;
      continue;
    }
    const val = pick(point);
    if (val == null || !Number.isFinite(val)) {
      if (currentRun.length) {
        runs.push(currentRun);
        currentRun = [];
      }
      lastAt = null;
      continue;
    }
    const x = width * (1 - age / HISTORY_WINDOW_MS);
    const f = Math.max(0, Math.min(1, val / maxValue));
    const y = down ? height * f : height * (1 - f);
    if (lastAt !== null && point.atMs - lastAt > 2500) {
      if (currentRun.length) runs.push(currentRun);
      currentRun = [{ x, y }];
    } else {
      currentRun.push({ x, y });
    }
    lastAt = point.atMs;
  }
  if (currentRun.length) runs.push(currentRun);

  const baselineY = down ? 0 : height;
  const lines: string[] = [];
  const areas: string[] = [];
  for (const run of runs) {
    if (run.length === 1) continue;
    const line = run
      .map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");
    lines.push(line);
    const first = run[0];
    const last = run[run.length - 1];
    areas.push(
      `${line} L${last.x.toFixed(1)},${baselineY.toFixed(1)} L${first.x.toFixed(1)},${baselineY.toFixed(1)} Z`,
    );
  }
  const lastRun = runs[runs.length - 1];
  const candidate = lastRun?.[lastRun.length - 1] ?? null;
  const lastPoint =
    candidate && candidate.x >= width * (1 - 2500 / HISTORY_WINDOW_MS)
      ? candidate
      : null;
  return { lines, areas, lastPoint };
}

export function networkLogGauge(bps: number | null | undefined): number | null {
  if (bps == null || !Number.isFinite(bps) || bps < 0) return null;
  return (Math.log10(Math.max(bps, 1e3) / 1e3) / 6) * 100;
}

/** Fallback projection when running in browser preview without native Windows IPC. */
export function snapshotToPerformanceFallback(
  snapshot: IslandSnapshot | null,
  history: PerformanceHistoryPoint[],
): PerformanceSnapshot | null {
  const latest = snapshot?.collection.latest;
  const settings = snapshot?.collection.settings;
  if (!latest || !settings?.enabled) return null;
  const gpu =
    settings.gpu && latest.gpus?.length
      ? latest.gpus.reduce((best, item) =>
          (item.dedicatedUsedBytes ?? 0) >= (best.dedicatedUsedBytes ?? 0)
            ? item
            : best,
        )
      : null;
  return {
    capturedAtMs: latest.capturedAtMs,
    cpuPercent: settings.cpu ? (latest.cpuPercent ?? null) : null,
    cpuKernelPercent: null,
    // Archived CurrentMhz readings are not the live Actual Frequency counter.
    cpuFrequencyMhz: null,
    logicalCores: 0,
    cores: [],
    corePeaks: [],
    memoryUsedBytes: settings.ram ? (latest.memoryUsedBytes ?? null) : null,
    memoryTotalBytes: settings.ram ? (latest.memoryTotalBytes ?? null) : null,
    memoryCacheBytes: null,
    memoryKernelBytes: null,
    memoryFreeBytes: null,
    gpu: gpu
      ? {
          name: gpu.name,
          utilizationPercent: gpu.utilizationPercent ?? null,
          temperatureC: null,
          dedicatedUsedBytes: gpu.dedicatedUsedBytes ?? null,
          dedicatedTotalBytes: null,
          sharedUsedBytes: gpu.sharedUsedBytes ?? null,
          sharedTotalBytes: null,
          engines: gpu.engines.map((e) => ({
            name: e.name,
            utilizationPercent: e.utilizationPercent,
          })),
        }
      : null,
    diskReadBps: settings.disk ? (latest.diskReadBytesPerSecond ?? null) : null,
    diskWriteBps: settings.disk ? (latest.diskWriteBytesPerSecond ?? null) : null,
    diskActivePercent: null,
    volumes: [],
    netRxBps: settings.network
      ? (latest.networkReceiveBytesPerSecond ?? null)
      : null,
    netTxBps: settings.network
      ? (latest.networkSendBytesPerSecond ?? null)
      : null,
    netLinkSpeedBps: null,
    netTotalRxBytes: null,
    netTotalTxBytes: null,
    byCpu: [],
    byMemory: [],
    byIo: [],
    history,
  };
}
