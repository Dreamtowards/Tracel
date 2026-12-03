import { useId, useState } from "react";
import {
  Battery,
  BatteryCharging,
  ChevronLeft,
  Gauge,
  Plug,
} from "lucide-react";
import ApplicationIcon from "../ApplicationIcon";
import {
  batteryStatus,
  percent as formatBatteryPercent,
  quotaSummary,
  type IslandSnapshot,
} from "./model";
import {
  buildSeriesSvg,
  cleanGpuName,
  computeMemoryBreakdown,
  formatBytes,
  formatCapacity,
  formatLinkSpeed,
  formatMhz,
  formatPercent,
  formatSpeed,
  gpuMemorySummary,
  groupCoreLoads,
  historyPeak,
  networkLogGauge,
  splitSpeed,
  throughputScale,
  type PerformanceHistoryPoint,
  type PerformanceProcess,
  type PerformanceSnapshot,
  type PerformanceView,
} from "./performanceModel";

const TONE = {
  cpu: "var(--perf-cpu)",
  gpu: "var(--perf-gpu)",
  memory: "var(--perf-ram)",
  disk: "var(--perf-disk)",
  network: "var(--perf-net)",
  kernel: "var(--perf-kernel)",
  cache: "var(--perf-cache)",
  free: "var(--perf-free)",
  hot: "var(--perf-hot)",
} as const;

function viewTone(view: Exclude<PerformanceView, "overview">): string {
  return TONE[view];
}

function viewLabel(view: Exclude<PerformanceView, "overview">): string {
  switch (view) {
    case "cpu":
      return "CPU";
    case "gpu":
      return "显卡";
    case "memory":
      return "内存";
    case "disk":
      return "磁盘";
    case "network":
      return "网络";
  }
}

function sumRates(a: number | null, b: number | null): number | null {
  if (a == null && b == null) return null;
  return (a ?? 0) + (b ?? 0);
}

function Sparkline({
  history,
  pick,
  nowMs,
  width = 120,
  height = 28,
  maxValue = 100,
  tone,
  glow = false,
  referenceMid = false,
}: {
  history: readonly PerformanceHistoryPoint[];
  pick: (point: PerformanceHistoryPoint) => number | null;
  nowMs: number;
  width?: number;
  height?: number;
  maxValue?: number;
  tone: string;
  glow?: boolean;
  referenceMid?: boolean;
}) {
  const gradId = useId();
  const { lines, areas, lastPoint } = buildSeriesSvg(
    history,
    pick,
    nowMs,
    width,
    height,
    maxValue,
    false,
  );
  return (
    <svg
      className="island-perf-spark"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone} stopOpacity="0.28" />
          <stop offset="100%" stopColor={tone} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      {referenceMid && (
        <line
          x1="0"
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="var(--island-line)"
          strokeDasharray="2 3"
          strokeWidth="0.7"
        />
      )}
      {areas.map((d, idx) => (
        <path key={`a-${idx}`} d={d} fill={`url(#${gradId})`} />
      ))}
      {lines.map((d, idx) => (
        <path
          key={`l-${idx}`}
          d={d}
          fill="none"
          stroke={tone}
          strokeWidth={glow ? "1.6" : "1.25"}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {glow && lastPoint && (
        <>
          <circle
            cx={lastPoint.x}
            cy={lastPoint.y}
            r="4.2"
            fill={tone}
            opacity="0.28"
          />
          <circle cx={lastPoint.x} cy={lastPoint.y} r="2.1" fill={tone} />
        </>
      )}
    </svg>
  );
}

function MirrorChart({
  history,
  pickTop,
  pickBottom,
  nowMs,
  maxValue,
  topTone,
  bottomTone,
}: {
  history: readonly PerformanceHistoryPoint[];
  pickTop: (point: PerformanceHistoryPoint) => number | null;
  pickBottom: (point: PerformanceHistoryPoint) => number | null;
  nowMs: number;
  maxValue: number;
  topTone: string;
  bottomTone: string;
}) {
  const topGrad = useId();
  const bottomGrad = useId();
  const width = 220;
  const half = 30;
  const topSeries = buildSeriesSvg(
    history,
    pickTop,
    nowMs,
    width,
    half - 1,
    maxValue,
    false,
  );
  const bottomSeries = buildSeriesSvg(
    history,
    pickBottom,
    nowMs,
    width,
    half - 1,
    maxValue,
    true,
  );
  return (
    <svg
      className="island-perf-mirror"
      viewBox={`0 0 ${width} ${half * 2}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={topGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={topTone} stopOpacity="0.32" />
          <stop offset="100%" stopColor={topTone} stopOpacity="0.03" />
        </linearGradient>
        <linearGradient id={bottomGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={bottomTone} stopOpacity="0.03" />
          <stop offset="100%" stopColor={bottomTone} stopOpacity="0.24" />
        </linearGradient>
      </defs>
      {topSeries.areas.map((d, i) => (
        <path key={`ta-${i}`} d={d} fill={`url(#${topGrad})`} />
      ))}
      {topSeries.lines.map((d, i) => (
        <path
          key={`tl-${i}`}
          d={d}
          fill="none"
          stroke={topTone}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      <g transform={`translate(0, ${half + 1})`}>
        {bottomSeries.areas.map((d, i) => (
          <path key={`ba-${i}`} d={d} fill={`url(#${bottomGrad})`} />
        ))}
        {bottomSeries.lines.map((d, i) => (
          <path
            key={`bl-${i}`}
            d={d}
            fill="none"
            stroke={bottomTone}
            strokeWidth="1.3"
            strokeOpacity="0.82"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </g>
      <line
        x1="0"
        y1={half}
        x2={width}
        y2={half}
        stroke="var(--island-line)"
        strokeWidth="0.9"
      />
    </svg>
  );
}

function LevelTank({
  value,
  tone,
}: {
  value: number | null;
  tone: string;
}) {
  const pct =
    value != null && Number.isFinite(value)
      ? Math.max(0, Math.min(100, value))
      : 0;
  const active = value != null && Number.isFinite(value) && pct > 0.4;
  return (
    <div className="island-perf-tank" aria-hidden="true">
      <div
        className="island-perf-tank-fill"
        style={{
          height: `${active ? Math.max(4, pct) : 0}%`,
          background: `linear-gradient(to top, color-mix(in srgb, ${tone} 34%, transparent), color-mix(in srgb, ${tone} 78%, transparent))`,
          borderTopColor: active && pct < 99 ? tone : "transparent",
          boxShadow: active
            ? `0 0 10px color-mix(in srgb, ${tone} 32%, transparent)`
            : "none",
        }}
      />
    </div>
  );
}

function CoreBars({
  cores,
  peaks,
  maxCols,
  tall = false,
}: {
  cores: readonly number[];
  peaks: readonly number[];
  maxCols: number;
  tall?: boolean;
}) {
  const grouped = groupCoreLoads(cores, peaks, maxCols);
  const cols = grouped.length
    ? grouped
    : Array.from({ length: 8 }, () => ({ load: 0, peak: 0 }));
  return (
    <div
      className={`island-perf-cores${tall ? " is-tall" : ""}`}
      aria-hidden="true"
    >
      {cols.map((col, idx) => {
        const hot = col.load >= 85;
        const tone = hot ? TONE.hot : TONE.cpu;
        return (
          <div key={idx} className="island-perf-core-col">
            <div
              className="island-perf-core-fill"
              style={{
                height: `${col.load > 0.5 ? Math.max(4, col.load) : 0}%`,
                background: tone,
              }}
            />
            {tall && col.peak - col.load > 3 && (
              <span
                className="island-perf-core-peak"
                style={{ bottom: `${Math.min(97, col.peak)}%` }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function HeroRing({
  value,
  big,
  unit,
  tone,
}: {
  value: number | null;
  big: string;
  unit: string;
  tone: string;
}) {
  const size = 86;
  const r = 36;
  const stroke = 6.5;
  const c = 2 * Math.PI * r;
  const frac =
    value != null && Number.isFinite(value)
      ? Math.max(0, Math.min(100, value)) / 100
      : 0;
  const dashOffset = c * (1 - frac);
  return (
    <div className="island-perf-hero-ring">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        shapeRendering="geometricPrecision"
      >
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={tone}
            strokeOpacity="0.14"
            strokeWidth={stroke}
          />
          {frac > 0.004 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={tone}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={dashOffset}
              style={{
                transition: "stroke-dashoffset 420ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            />
          )}
        </g>
      </svg>
      <div className="island-perf-hero-center">
        <strong className={big.length > 4 ? "is-compact" : undefined}>
          {big}
        </strong>
        <span>{unit}</span>
      </div>
    </div>
  );
}

function ProcessIcon({
  process,
  tone,
}: {
  process: PerformanceProcess;
  tone: string;
}) {
  const letter = (process.name.trim()[0] ?? "?").toUpperCase();
  const fallback = (
    <span
      className="island-perf-proc-badge"
      style={{
        background: `color-mix(in srgb, ${tone} 18%, transparent)`,
        color: tone,
      }}
      aria-hidden="true"
    >
      {letter}
    </span>
  );
  if (!process.executable) return fallback;
  return (
    <span className="island-perf-proc-icon" aria-hidden="true">
      <ApplicationIcon executable={process.executable} fallback={fallback} />
    </span>
  );
}

function ProcessList({
  items,
  mode,
  tone,
  limit,
  scrollable = false,
  onHover,
}: {
  items: readonly PerformanceProcess[];
  mode: "cpu" | "memory" | "io";
  tone: string;
  limit: number;
  scrollable?: boolean;
  onHover?: (index: number | null) => void;
}) {
  if (!items.length) {
    return <p className="island-perf-collecting">正在统计进程…</p>;
  }
  const visible = scrollable ? items : items.slice(0, limit);
  const val = (p: PerformanceProcess) =>
    mode === "cpu"
      ? p.cpuPercent
      : mode === "memory"
        ? p.memoryBytes
        : p.ioBytesPerSec;
  const label = (p: PerformanceProcess) =>
    mode === "cpu"
      ? `${p.cpuPercent.toFixed(1)}%`
      : mode === "memory"
        ? formatBytes(p.memoryBytes)
        : formatSpeed(p.ioBytesPerSec);
  const top = Math.max(0.001, val(visible[0]));

  return (
    <div
      className={`island-perf-proc-list${scrollable ? " is-scrollable" : ""}`}
      onMouseLeave={() => onHover?.(null)}
    >
      {visible.map((proc, index) => {
        const share = Math.max(0.04, Math.min(1, val(proc) / top));
        return (
          <div
            key={`${proc.name}-${proc.pid}`}
            className="island-perf-proc-row"
            onMouseEnter={() => onHover?.(index)}
          >
            <ProcessIcon process={proc} tone={tone} />
            <span className="island-perf-proc-name" title={proc.name}>
              {proc.name}
            </span>
            <span className="island-perf-proc-track" aria-hidden="true">
              <i
                style={{
                  width: `${(share * 100).toFixed(1)}%`,
                  background: tone,
                  opacity: Math.max(0.42, 1 - index * 0.11),
                }}
              />
            </span>
            <strong className="island-perf-proc-val">{label(proc)}</strong>
          </div>
        );
      })}
    </div>
  );
}

function OverviewView({
  perf,
  snapshot,
  error,
  onSelect,
  onQuota,
  onSources,
}: {
  perf: PerformanceSnapshot | null;
  snapshot: IslandSnapshot | null;
  error?: string;
  onSelect: (view: Exclude<PerformanceView, "overview">) => void;
  onQuota: () => void;
  onSources: () => void;
}) {
  const now = Date.now();
  const history = perf?.history ?? [];
  const cpuPeak = historyPeak(history, (p) => p.cpuPercent);
  const gpuPeak = historyPeak(history, (p) => p.gpuPercent);
  const ramPeak = historyPeak(history, (p) => p.ramPercent);

  const gpuInfo = perf?.gpu ?? null;
  const gpuMem = gpuMemorySummary(gpuInfo);
  const vramShare =
    gpuMem.used != null && gpuMem.total != null && gpuMem.total > 0
      ? Math.min(1, Math.max(0, gpuMem.used / gpuMem.total))
      : 0;

  const mem = perf ? computeMemoryBreakdown(perf) : null;
  const ramPercent = mem ? (100 * mem.used) / mem.total : null;

  const diskScale = throughputScale(
    history,
    (p) => p.diskReadBps,
    (p) => p.diskWriteBps,
    1e6,
  );
  const netScale = throughputScale(
    history,
    (p) => p.netRxBps,
    (p) => p.netTxBps,
    64e3,
  );

  const battery = batteryStatus(snapshot, now);
  const quota = quotaSummary(snapshot?.quota, now);
  const BatteryIcon = battery?.charging
    ? BatteryCharging
    : battery?.present === false
      ? Plug
      : Battery;
  const batteryText = !battery
    ? "未采集"
    : battery.present === false
      ? "无电池"
      : formatBatteryPercent(battery.percent);
  const batterySub = !battery
    ? "电源未开启"
    : battery.charging
      ? "正在充电"
      : battery.pluggedIn === true
        ? "已接电源"
        : battery.pluggedIn === false
          ? "使用电池"
          : "状态未知";

  return (
    <div className="island-perf-overview">
      <div className="island-perf-hero-grid">
        {/* CPU Card */}
        <button
          className="island-perf-card"
          style={{ "--card-tone": TONE.cpu } as React.CSSProperties}
          onClick={() => onSelect("cpu")}
        >
          <div className="island-perf-card-head">
            <span className="island-perf-card-title">
              <i style={{ background: TONE.cpu }} />
              CPU
            </span>
            <small>{cpuPeak != null ? `峰值 ${Math.round(cpuPeak)}%` : ""}</small>
          </div>
          <div className="island-perf-card-body">
            <div className="island-perf-card-left">
              <div className="island-perf-big-num">
                {perf?.cpuPercent != null ? (
                  <>
                    <strong>{Math.round(perf.cpuPercent)}</strong>
                    <span>%</span>
                  </>
                ) : (
                  <strong className="is-empty">—</strong>
                )}
              </div>
              <div className="island-perf-sub" title="Windows 实际频率 · 采样区间内的系统汇总值">
                {formatMhz(perf?.cpuFrequencyMhz)}
              </div>
              <div className="island-perf-spark-box">
                <Sparkline
                  history={history}
                  pick={(p) => p.cpuPercent}
                  nowMs={now}
                  tone={TONE.cpu}
                  glow
                />
              </div>
            </div>
            <LevelTank value={perf?.cpuPercent ?? null} tone={TONE.cpu} />
          </div>
          <div className="island-perf-card-foot">
            <div className="island-perf-foot-meta">
              <span>逻辑核心</span>
              <strong>
                {perf?.logicalCores ? perf.logicalCores : "—"}
              </strong>
            </div>
            <CoreBars
              cores={perf?.cores ?? []}
              peaks={perf?.corePeaks ?? []}
              maxCols={14}
            />
          </div>
        </button>

        {/* GPU Card */}
        <button
          className="island-perf-card"
          style={{ "--card-tone": TONE.gpu } as React.CSSProperties}
          onClick={() => onSelect("gpu")}
        >
          <div className="island-perf-card-head">
            <span className="island-perf-card-title">
              <i style={{ background: TONE.gpu }} />
              显卡
            </span>
            <small>{gpuPeak != null ? `峰值 ${Math.round(gpuPeak)}%` : ""}</small>
          </div>
          <div className="island-perf-card-body">
            <div className="island-perf-card-left">
              <div className="island-perf-big-num">
                {gpuInfo?.utilizationPercent != null ? (
                  <>
                    <strong>{Math.round(gpuInfo.utilizationPercent)}</strong>
                    <span>%</span>
                  </>
                ) : (
                  <strong className="is-empty">—</strong>
                )}
              </div>
              <div
                className="island-perf-sub"
                title={gpuInfo?.name || "显卡"}
              >
                {gpuInfo?.temperatureC != null
                  ? `${Math.round(gpuInfo.temperatureC)} °C`
                  : cleanGpuName(gpuInfo?.name)}
              </div>
              <div className="island-perf-spark-box">
                <Sparkline
                  history={history}
                  pick={(p) => p.gpuPercent}
                  nowMs={now}
                  tone={TONE.gpu}
                  glow
                />
              </div>
            </div>
            <LevelTank
              value={gpuInfo?.utilizationPercent ?? null}
              tone={TONE.gpu}
            />
          </div>
          <div className="island-perf-card-foot">
            <div className="island-perf-foot-meta">
              <span>{gpuMem.integrated ? "共享显存" : "专用显存"}</span>
              <strong>{formatCapacity(gpuMem.used, gpuMem.total)}</strong>
            </div>
            <div className="island-perf-segbar">
              <span
                style={{
                  width: `${(vramShare * 100).toFixed(1)}%`,
                  background: TONE.gpu,
                }}
              />
            </div>
          </div>
        </button>

        {/* Memory Card */}
        <button
          className="island-perf-card"
          style={{ "--card-tone": TONE.memory } as React.CSSProperties}
          onClick={() => onSelect("memory")}
        >
          <div className="island-perf-card-head">
            <span className="island-perf-card-title">
              <i style={{ background: TONE.memory }} />
              内存
            </span>
            <small>{ramPeak != null ? `峰值 ${Math.round(ramPeak)}%` : ""}</small>
          </div>
          <div className="island-perf-card-body">
            <div className="island-perf-card-left">
              <div className="island-perf-big-num">
                {ramPercent != null ? (
                  <>
                    <strong>{Math.round(ramPercent)}</strong>
                    <span>%</span>
                  </>
                ) : (
                  <strong className="is-empty">—</strong>
                )}
              </div>
              <div className="island-perf-sub">
                {formatCapacity(perf?.memoryUsedBytes, perf?.memoryTotalBytes)}
              </div>
              <div className="island-perf-spark-box">
                <Sparkline
                  history={history}
                  pick={(p) => p.ramPercent}
                  nowMs={now}
                  tone={TONE.memory}
                  glow
                />
              </div>
            </div>
            <LevelTank value={ramPercent} tone={TONE.memory} />
          </div>
          <div className="island-perf-card-foot">
            <div className="island-perf-foot-meta">
              <span>可用</span>
              <strong>{mem ? formatBytes(mem.available) : "—"}</strong>
            </div>
            <div className="island-perf-segbar">
              {mem ? (
                <>
                  <span
                    style={{
                      width: `${((100 * mem.apps) / mem.total).toFixed(1)}%`,
                      background: TONE.memory,
                    }}
                  />
                  <span
                    style={{
                      width: `${((100 * mem.kernel) / mem.total).toFixed(1)}%`,
                      background: TONE.kernel,
                    }}
                  />
                  <span
                    style={{
                      width: `${((100 * mem.cache) / mem.total).toFixed(1)}%`,
                      background: TONE.cache,
                    }}
                  />
                </>
              ) : null}
            </div>
          </div>
        </button>
      </div>

      {/* Throughput Row: Disk & Network */}
      <div className="island-perf-io-grid">
        <button
          className="island-perf-io-card"
          style={{ "--card-tone": TONE.disk } as React.CSSProperties}
          onClick={() => onSelect("disk")}
        >
          <div className="island-perf-io-bg">
            <Sparkline
              history={history}
              pick={(p) => sumRates(p.diskReadBps, p.diskWriteBps)}
              nowMs={now}
              maxValue={diskScale * 2}
              tone={TONE.disk}
            />
          </div>
          <div className="island-perf-io-head">
            <span className="island-perf-card-title">
              <i style={{ background: TONE.disk }} />
              磁盘
            </span>
            <small>
              {perf?.diskActivePercent != null
                ? `活动 ${Math.round(perf.diskActivePercent)}%`
                : ""}
            </small>
          </div>
          <div className="island-perf-io-vals">
            <div>
              <span style={{ color: TONE.disk }}>读</span>
              <strong>{formatSpeed(perf?.diskReadBps)}</strong>
            </div>
            <div>
              <span style={{ color: TONE.disk, opacity: 0.78 }}>写</span>
              <strong>{formatSpeed(perf?.diskWriteBps)}</strong>
            </div>
          </div>
        </button>

        <button
          className="island-perf-io-card"
          style={{ "--card-tone": TONE.network } as React.CSSProperties}
          onClick={() => onSelect("network")}
        >
          <div className="island-perf-io-bg">
            <Sparkline
              history={history}
              pick={(p) => sumRates(p.netRxBps, p.netTxBps)}
              nowMs={now}
              maxValue={netScale * 2}
              tone={TONE.network}
            />
          </div>
          <div className="island-perf-io-head">
            <span className="island-perf-card-title">
              <i style={{ background: TONE.network }} />
              网络
            </span>
            <small>
              {perf?.netLinkSpeedBps
                ? formatLinkSpeed(perf.netLinkSpeedBps)
                : ""}
            </small>
          </div>
          <div className="island-perf-io-vals">
            <div>
              <span style={{ color: TONE.network }}>↓</span>
              <strong>{formatSpeed(perf?.netRxBps)}</strong>
            </div>
            <div>
              <span style={{ color: TONE.network, opacity: 0.78 }}>↑</span>
              <strong>{formatSpeed(perf?.netTxBps)}</strong>
            </div>
          </div>
        </button>
      </div>

      {/* Top Processes Split Table */}
      <div className="island-perf-proc-card">
        <div className="island-perf-proc-col">
          <button
            className="island-perf-proc-col-head"
            onClick={() => onSelect("cpu")}
          >
            <i style={{ background: TONE.cpu }} />
            <span>CPU 最高</span>
          </button>
          <ProcessList
            items={perf?.byCpu ?? []}
            mode="cpu"
            tone={TONE.cpu}
            limit={4}
          />
        </div>
        <div className="island-perf-proc-divider" aria-hidden="true" />
        <div className="island-perf-proc-col">
          <button
            className="island-perf-proc-col-head"
            onClick={() => onSelect("memory")}
          >
            <i style={{ background: TONE.memory }} />
            <span>内存最多</span>
          </button>
          <ProcessList
            items={perf?.byMemory ?? []}
            mode="memory"
            tone={TONE.memory}
            limit={4}
          />
        </div>
      </div>

      {/* Compact Battery & Quota Pill Strip */}
      <div className="island-perf-pills">
        <button
          className="island-perf-pill"
          onClick={onSources}
          title="查看电量数据源"
        >
          <BatteryIcon size={13} />
          <span className="island-perf-pill-label">电量</span>
          <strong>{batteryText}</strong>
          <small>{batterySub}</small>
        </button>
        <button
          className="island-perf-pill"
          onClick={onQuota}
          title={
            quota ? `${quota.provider} · ${quota.name}` : "查看 AI 额度"
          }
        >
          <Gauge size={13} />
          <span className="island-perf-pill-label">
            Quota{quota?.stale ? " · 上次" : ""}
          </span>
          <strong>
            {quota ? formatBatteryPercent(100 - quota.remaining) : "—"}
          </strong>
          <small>
            {quota ? `${quota.provider} · ${quota.name}` : "暂无额度"}
          </small>
        </button>
      </div>

      {error && (
        <p className="island-status" role="status">
          {error}
        </p>
      )}
    </div>
  );
}

function DetailView({
  view,
  perf,
  onSelect,
}: {
  view: Exclude<PerformanceView, "overview">;
  perf: PerformanceSnapshot | null;
  onSelect: (next: PerformanceView) => void;
}) {
  const now = Date.now();
  const history = perf?.history ?? [];
  const [hoveredSeg, setHoveredSeg] = useState<number | null>(null);
  const [hoveredAvailable, setHoveredAvailable] = useState(false);
  const [hoveredProc, setHoveredProc] = useState<number | null>(null);

  const tabs: Exclude<PerformanceView, "overview">[] = [
    "cpu",
    "gpu",
    "memory",
    "disk",
    "network",
  ];

  const diskScale = throughputScale(
    history,
    (p) => p.diskReadBps,
    (p) => p.diskWriteBps,
    1e6,
  );
  const netScale = throughputScale(
    history,
    (p) => p.netRxBps,
    (p) => p.netTxBps,
    64e3,
  );

  const tone = viewTone(view);
  const mem = perf ? computeMemoryBreakdown(perf) : null;
  const ramPercent = mem ? (100 * mem.used) / mem.total : null;

  const renderTabSummary = (t: Exclude<PerformanceView, "overview">) => {
    switch (t) {
      case "cpu":
        return {
          value: formatPercent(perf?.cpuPercent),
          max: 100,
          pick: (p: PerformanceHistoryPoint) => p.cpuPercent,
        };
      case "gpu":
        return {
          value: formatPercent(perf?.gpu?.utilizationPercent),
          max: 100,
          pick: (p: PerformanceHistoryPoint) => p.gpuPercent,
        };
      case "memory":
        return {
          value: formatPercent(ramPercent),
          max: 100,
          pick: (p: PerformanceHistoryPoint) => p.ramPercent,
        };
      case "disk":
        return {
          value: formatSpeed(
            sumRates(perf?.diskReadBps ?? null, perf?.diskWriteBps ?? null),
          ),
          max: diskScale * 2,
          pick: (p: PerformanceHistoryPoint) =>
            sumRates(p.diskReadBps, p.diskWriteBps),
        };
      case "network":
        return {
          value: formatSpeed(perf?.netRxBps),
          max: netScale * 2,
          pick: (p: PerformanceHistoryPoint) => p.netRxBps,
        };
    }
  };

  let heroValue: number | null = null;
  let heroBig = "—";
  let heroUnit = "占用";
  let heroRows: { label: string; value: string; hot?: boolean }[] = [];

  if (view === "cpu") {
    heroValue = perf?.cpuPercent ?? null;
    heroBig = formatPercent(heroValue);
    heroUnit = "占用";
    const kernel = perf?.cpuKernelPercent ?? null;
    const user =
      heroValue != null && kernel != null ? Math.max(0, heroValue - kernel) : null;
    heroRows = [
      { label: "实际频率", value: formatMhz(perf?.cpuFrequencyMhz) },
      { label: "用户态", value: formatPercent(user) },
      { label: "内核态", value: formatPercent(kernel) },
      {
        label: "1 分钟峰值",
        value: formatPercent(historyPeak(history, (p) => p.cpuPercent)),
      },
    ];
  } else if (view === "gpu") {
    const gpu = perf?.gpu ?? null;
    heroValue = gpu?.utilizationPercent ?? null;
    heroBig = formatPercent(heroValue);
    heroUnit = "占用";
    heroRows = [
      ...(gpu?.temperatureC != null
        ? [
            {
              label: "温度",
              value: `${Math.round(gpu.temperatureC)} °C`,
              hot: gpu.temperatureC >= 85,
            },
          ]
        : []),
      {
        label: "专用显存",
        value: formatBytes(gpu?.dedicatedUsedBytes),
      },
      {
        label: "共享显存",
        value: formatBytes(gpu?.sharedUsedBytes),
      },
      {
        label: "1 分钟峰值",
        value: formatPercent(historyPeak(history, (p) => p.gpuPercent)),
      },
    ];
  } else if (view === "memory") {
    heroValue = ramPercent;
    heroBig = formatPercent(ramPercent);
    heroUnit = "已用";
    heroRows = [
      { label: "已用", value: mem ? formatBytes(mem.used) : "—" },
      { label: "可用", value: mem ? formatBytes(mem.available) : "—" },
      { label: "缓存", value: mem ? formatBytes(mem.cache) : "—" },
      { label: "总量", value: mem ? formatBytes(mem.total) : "—" },
    ];
  } else if (view === "disk") {
    heroValue = perf?.diskActivePercent ?? null;
    heroBig = formatPercent(heroValue);
    heroUnit = "活动时间";
    const total = sumRates(perf?.diskReadBps ?? null, perf?.diskWriteBps ?? null);
    heroRows = [
      { label: "读取", value: formatSpeed(perf?.diskReadBps) },
      { label: "写入", value: formatSpeed(perf?.diskWriteBps) },
      { label: "合计", value: formatSpeed(total) },
      {
        label: "1 分钟峰值",
        value: formatSpeed(
          historyPeak(history, (p) => sumRates(p.diskReadBps, p.diskWriteBps)),
        ),
      },
    ];
  } else {
    heroValue = networkLogGauge(perf?.netTxBps);
    const [valPart, unitPart] = splitSpeed(perf?.netTxBps);
    heroBig = valPart;
    heroUnit = unitPart ? `${unitPart} 上传` : "上传";
    const maxRate = Math.max(perf?.netRxBps ?? 0, perf?.netTxBps ?? 0);
    const linkBusy =
      perf?.netLinkSpeedBps && perf.netLinkSpeedBps > 0
        ? Math.min(100, (maxRate * 800) / perf.netLinkSpeedBps)
        : null;
    heroRows = [
      { label: "下载", value: formatSpeed(perf?.netRxBps) },
      { label: "链路", value: formatLinkSpeed(perf?.netLinkSpeedBps) },
      { label: "链路占用", value: formatPercent(linkBusy) },
      {
        label: "1 分钟峰值",
        value: formatSpeed(historyPeak(history, (p) => p.netTxBps)),
      },
    ];
  }

  return (
    <div className="island-perf-detail">
      {/* Top Back + Hardware Switcher */}
      <div className="island-perf-detail-nav">
        <button
          className="island-perf-back"
          title="返回总览"
          aria-label="返回总览"
          onClick={() => onSelect("overview")}
        >
          <ChevronLeft size={14} />
          <span>总览</span>
        </button>
        <div className="island-perf-tabs" role="tablist" aria-label="硬件详情">
          {tabs.map((item) => {
            const tabTone = viewTone(item);
            const summary = renderTabSummary(item);
            const active = item === view;
            return (
              <button
                key={item}
                role="tab"
                aria-selected={active}
                className={active ? "is-active" : undefined}
                style={
                  active ? ({ "--tab-tone": tabTone } as React.CSSProperties) : undefined
                }
                onClick={() => onSelect(item)}
              >
                <span className="island-perf-tab-head">
                  <i style={{ background: tabTone }} />
                  <span>{viewLabel(item)}</span>
                </span>
                <strong>{summary.value}</strong>
                <span className="island-perf-tab-spark">
                  <Sparkline
                    history={history}
                    pick={summary.pick}
                    nowMs={now}
                    maxValue={summary.max}
                    tone={tabTone}
                  />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Two-Column Body */}
      <div className="island-perf-detail-body">
        <aside className="island-perf-hero-col">
          <HeroRing
            value={heroValue}
            big={heroBig}
            unit={heroUnit}
            tone={tone}
          />
          <dl className="island-perf-spec-list">
            {heroRows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd style={row.hot ? { color: TONE.hot } : undefined}>
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </aside>

        <div className="island-perf-viz-col">
          {view === "cpu" && (
            <>
              <div className="island-perf-sec-head">
                <span>最近一分钟</span>
                <small>
                  {(() => {
                    const p = historyPeak(history, (pt) => pt.cpuPercent);
                    return p != null ? `峰值 ${Math.round(p)}%` : "";
                  })()}
                </small>
              </div>
              <div className="island-perf-chart-box">
                <Sparkline
                  history={history}
                  pick={(p) => p.cpuPercent}
                  nowMs={now}
                  width={220}
                  height={48}
                  tone={TONE.cpu}
                  glow
                  referenceMid
                />
              </div>

              <div className="island-perf-sec-head">
                <span>
                  逻辑处理器
                  {perf?.logicalCores ? ` · ${perf.logicalCores}` : ""}
                </span>
                <small>
                  {perf?.cores.length
                    ? `最忙核心 ${Math.round(Math.max(...perf.cores))}%`
                    : ""}
                </small>
              </div>
              <CoreBars
                cores={perf?.cores ?? []}
                peaks={perf?.corePeaks ?? []}
                maxCols={32}
                tall
              />

              <div className="island-perf-sec-head">
                <span>占用最高的程序</span>
              </div>
              <ProcessList
                items={perf?.byCpu ?? []}
                mode="cpu"
                tone={TONE.cpu}
                limit={5}
                scrollable
              />
            </>
          )}

          {view === "gpu" && (
            <>
              <div className="island-perf-sec-head">
                <span>最近一分钟</span>
                <small>
                  {(() => {
                    const p = historyPeak(history, (pt) => pt.gpuPercent);
                    return p != null ? `峰值 ${Math.round(p)}%` : "";
                  })()}
                </small>
              </div>
              <div className="island-perf-chart-box">
                <Sparkline
                  history={history}
                  pick={(p) => p.gpuPercent}
                  nowMs={now}
                  width={220}
                  height={48}
                  tone={TONE.gpu}
                  glow
                  referenceMid
                />
              </div>

              <div className="island-perf-sec-head">
                <span>引擎</span>
              </div>
              <div className="island-perf-bar-rows">
                {perf?.gpu?.engines.length ? (
                  perf.gpu.engines.slice(0, 4).map((eng) => (
                    <div key={eng.name} className="island-perf-bar-row">
                      <span>{eng.name}</span>
                      <div className="island-perf-bar-track">
                        <i
                          style={{
                            width: `${Math.min(100, eng.utilizationPercent).toFixed(1)}%`,
                            background: TONE.gpu,
                          }}
                        />
                      </div>
                      <strong>{Math.round(eng.utilizationPercent)}%</strong>
                    </div>
                  ))
                ) : (
                  <p className="island-perf-collecting">暂无引擎负载数据</p>
                )}
              </div>

              <div className="island-perf-sec-head">
                <span
                  style={{ color: TONE.gpu }}
                  title={perf?.gpu?.name}
                >
                  {cleanGpuName(perf?.gpu?.name)}
                </span>
                <small>显存</small>
              </div>
              <div className="island-perf-bar-rows">
                {(
                  [
                    [
                      "专用",
                      perf?.gpu?.dedicatedUsedBytes ?? null,
                      perf?.gpu?.dedicatedTotalBytes ?? null,
                    ],
                    [
                      "共享",
                      perf?.gpu?.sharedUsedBytes ?? null,
                      perf?.gpu?.sharedTotalBytes ?? null,
                    ],
                  ] as const
                ).map(([lbl, used, total]) => {
                  const pct =
                    used != null && total != null && total > 0
                      ? Math.min(100, (100 * used) / total)
                      : 0;
                  return (
                    <div key={lbl} className="island-perf-bar-row">
                      <span>{lbl}</span>
                      <div className="island-perf-bar-track">
                        <i
                          style={{
                            width: `${pct.toFixed(1)}%`,
                            background: TONE.gpu,
                          }}
                        />
                      </div>
                      <strong className="is-wide">
                        {formatCapacity(used, total)}
                      </strong>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {view === "memory" && (
            <>
              <div className="island-perf-sec-head">
                <span>内存构成</span>
                <small
                  style={{
                    color:
                      hoveredProc != null ||
                      hoveredSeg != null ||
                      hoveredAvailable
                        ? "var(--island-text)"
                        : undefined,
                  }}
                >
                  {(() => {
                    if (!mem) return "—";
                    const procs = perf?.byMemory ?? [];
                    if (hoveredProc != null && procs[hoveredProc]) {
                      return `${procs[hoveredProc].name} ${formatBytes(procs[hoveredProc].memoryBytes)}`;
                    }
                    if (hoveredAvailable) {
                      return `可用 ${formatBytes(mem.available)}`;
                    }
                    const labels = ["程序", "内核", "缓存", "空闲"];
                    const values = [mem.apps, mem.kernel, mem.cache, mem.free];
                    if (hoveredSeg != null && labels[hoveredSeg]) {
                      return `${labels[hoveredSeg]} ${formatBytes(values[hoveredSeg])}`;
                    }
                    return `可用 ${formatBytes(mem.available)}`;
                  })()}
                </small>
              </div>

              {mem ? (
                <div className="island-perf-mem-wrap">
                  <div
                    className="island-perf-mem-bar"
                    onMouseLeave={() => {
                      setHoveredSeg(null);
                      setHoveredAvailable(false);
                    }}
                  >
                    {[
                      { key: "apps", val: mem.apps, color: TONE.memory },
                      { key: "kernel", val: mem.kernel, color: TONE.kernel },
                      { key: "cache", val: mem.cache, color: TONE.cache },
                      { key: "free", val: mem.free, color: TONE.free },
                    ].map((seg, idx) => {
                      const pct = (100 * seg.val) / mem.total;
                      const dimmed =
                        hoveredProc != null
                          ? true
                          : hoveredAvailable
                            ? idx < 2
                            : hoveredSeg != null && hoveredSeg !== idx;
                      return (
                        <span
                          key={seg.key}
                          className="island-perf-mem-seg"
                          style={{
                            width: `${pct.toFixed(2)}%`,
                            background: seg.color,
                            opacity: dimmed ? 0.28 : 1,
                          }}
                          onMouseEnter={() => {
                            if (idx >= 2) {
                              setHoveredAvailable(idx === 3);
                              setHoveredSeg(idx);
                            } else {
                              setHoveredAvailable(false);
                              setHoveredSeg(idx);
                            }
                          }}
                        />
                      );
                    })}
                    {hoveredProc != null &&
                      perf?.byMemory[hoveredProc] &&
                      (() => {
                        const procs = perf.byMemory;
                        const before = procs
                          .slice(0, hoveredProc)
                          .reduce((acc, p) => acc + p.memoryBytes, 0);
                        const appsLimit = mem.apps / mem.total;
                        const left = Math.min(appsLimit, before / mem.total);
                        const width = Math.min(
                          appsLimit - left,
                          procs[hoveredProc].memoryBytes / mem.total,
                        );
                        return (
                          <i
                            className="island-perf-mem-highlight"
                            style={{
                              left: `${(left * 100).toFixed(2)}%`,
                              width: `${Math.max(0.8, width * 100).toFixed(2)}%`,
                              background: TONE.memory,
                            }}
                          />
                        );
                      })()}
                  </div>
                  <div className="island-perf-mem-legend">
                    {[
                      { label: "程序", val: mem.apps, color: TONE.memory },
                      { label: "内核", val: mem.kernel, color: TONE.kernel },
                      { label: "缓存", val: mem.cache, color: TONE.cache },
                      { label: "空闲", val: mem.free, color: TONE.free },
                    ].map((item, idx) => {
                      const active =
                        hoveredProc != null
                          ? idx === 0
                          : hoveredSeg == null || hoveredSeg === idx;
                      return (
                        <div
                          key={item.label}
                          className={active ? undefined : "is-dimmed"}
                        >
                          <i style={{ background: item.color }} />
                          <span>{item.label}</span>
                          <strong>{formatBytes(item.val)}</strong>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="island-perf-collecting">等待内存数据…</p>
              )}

              <div className="island-perf-sec-head">
                <span>最近一分钟</span>
                <small>
                  {(() => {
                    const p = historyPeak(history, (pt) => pt.ramPercent);
                    return p != null ? `峰值 ${Math.round(p)}%` : "";
                  })()}
                </small>
              </div>
              <div className="island-perf-chart-box is-short">
                <Sparkline
                  history={history}
                  pick={(p) => p.ramPercent}
                  nowMs={now}
                  width={220}
                  height={32}
                  tone={TONE.memory}
                  glow
                />
              </div>

              <div className="island-perf-sec-head">
                <span>占用内存最多的程序</span>
              </div>
              <ProcessList
                items={perf?.byMemory ?? []}
                mode="memory"
                tone={TONE.memory}
                limit={5}
                scrollable
                onHover={setHoveredProc}
              />
            </>
          )}

          {view === "disk" && (
            <>
              <div className="island-perf-sec-head">
                <span>读取 ↑ · 写入 ↓</span>
                <small>刻度 {formatSpeed(diskScale)}</small>
              </div>
              <div className="island-perf-chart-box">
                <MirrorChart
                  history={history}
                  pickTop={(p) => p.diskReadBps}
                  pickBottom={(p) => p.diskWriteBps}
                  nowMs={now}
                  maxValue={diskScale}
                  topTone={TONE.disk}
                  bottomTone={TONE.disk}
                />
              </div>

              <div className="island-perf-sec-head">
                <span>本地分区</span>
                <small>
                  {perf && perf.volumes.length > 3
                    ? `另有 ${perf.volumes.length - 3} 个分区`
                    : ""}
                </small>
              </div>
              <div className="island-perf-bar-rows">
                {perf?.volumes.length ? (
                  perf.volumes.slice(0, 3).map((vol) => {
                    const pct =
                      vol.totalBytes > 0
                        ? Math.min(100, (100 * vol.usedBytes) / vol.totalBytes)
                        : 0;
                    const barTone = pct >= 90 ? TONE.hot : TONE.disk;
                    return (
                      <div key={vol.letter} className="island-perf-bar-row">
                        <span className="is-drive">{vol.letter}:</span>
                        <div className="island-perf-bar-track">
                          <i
                            style={{
                              width: `${pct.toFixed(1)}%`,
                              background: barTone,
                            }}
                          />
                        </div>
                        <strong className="is-wide">
                          {formatCapacity(vol.usedBytes, vol.totalBytes)}
                        </strong>
                      </div>
                    );
                  })
                ) : (
                  <p className="island-perf-collecting">正在读取分区…</p>
                )}
              </div>

              <div className="island-perf-sec-head">
                <span>读写最多的程序</span>
              </div>
              <ProcessList
                items={perf?.byIo ?? []}
                mode="io"
                tone={TONE.disk}
                limit={4}
              />
            </>
          )}

          {view === "network" && (
            <>
              <div className="island-perf-sec-head">
                <span>上传 ↑ · 下载 ↓</span>
                <small>刻度 {formatSpeed(netScale)}</small>
              </div>
              <div className="island-perf-chart-box is-tall">
                <MirrorChart
                  history={history}
                  pickTop={(p) => p.netTxBps}
                  pickBottom={(p) => p.netRxBps}
                  nowMs={now}
                  maxValue={netScale}
                  topTone={TONE.network}
                  bottomTone={TONE.network}
                />
              </div>

              <div className="island-perf-sec-head">
                <span>网卡启用以来</span>
              </div>
              <div className="island-perf-net-totals">
                {(
                  [
                    {
                      label: "已发送",
                      val: perf?.netTotalTxBytes ?? null,
                      opacity: 0.72,
                    },
                    {
                      label: "已接收",
                      val: perf?.netTotalRxBytes ?? null,
                      opacity: 1,
                    },
                    {
                      label: "合计",
                      val:
                        perf?.netTotalRxBytes != null &&
                        perf?.netTotalTxBytes != null
                          ? perf.netTotalRxBytes + perf.netTotalTxBytes
                          : null,
                      opacity: 0.35,
                    },
                  ] as const
                ).map((item) => (
                  <div key={item.label} className="island-perf-net-row">
                    <i
                      style={{
                        background: TONE.network,
                        opacity: item.opacity,
                      }}
                    />
                    <span>{item.label}</span>
                    <strong>{formatBytes(item.val)}</strong>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function PerformancePage({
  perf,
  snapshot,
  error,
  view: controlledView,
  onViewChange,
  onQuota,
  onSources,
}: {
  perf: PerformanceSnapshot | null;
  snapshot: IslandSnapshot | null;
  error?: string;
  view?: PerformanceView;
  onViewChange?: (view: PerformanceView) => void;
  onQuota: () => void;
  onSources: () => void;
}) {
  const [localView, setLocalView] = useState<PerformanceView>("overview");
  const view = controlledView ?? localView;
  const setView = onViewChange ?? setLocalView;

  return (
    <div className="island-perf-root" key="overview">
      {view === "overview" ? (
        <OverviewView
          perf={perf}
          snapshot={snapshot}
          error={error}
          onSelect={setView}
          onQuota={onQuota}
          onSources={onSources}
        />
      ) : (
        <DetailView view={view} perf={perf} onSelect={setView} />
      )}
    </div>
  );
}
