import type { CSSProperties } from "react";
import {
  providerQuota,
  providerLabels,
  resetLabel,
  type QuotaProvider,
} from "./quotaWidgets";
import {
  providerRingCard,
  summaryRingCard,
  type QuotaRingBrand,
} from "./quotaRingModel";
import { ActivityRing } from "./QuotaRings";
import { ArrowDown, ArrowUp, ArrowUpDown, Gauge, HardDrive, Plug } from "lucide-react";
import type { BatteryObservation } from "@tracel/timeline/desktop/platformTypes";
import {
  combinedIoRate,
  currentSample,
  focusCompactMinutes,
  groupedWidgets,
  batteryStatus,
  quotaSummary,
  widgetDetail,
  widgetLabels,
  widgetValue,
  widgetMime,
  type IslandPreferences,
  type WidgetId,
  type IslandSnapshot,
} from "./model";
import { compactCpuFrequency, type PerformanceView } from "./performanceModel";
import { useCpuFrequency } from "./usePerformance";

export type WidgetNavigateTarget =
  | { tab: "overview"; perfView: PerformanceView }
  | { tab: "quota" };

function widgetNavigateTarget(groupId: string): WidgetNavigateTarget | null {
  if (
    groupId === "cpu" ||
    groupId === "gpu" ||
    groupId === "memory" ||
    groupId === "disk" ||
    groupId === "network"
  ) {
    return { tab: "overview", perfView: groupId };
  }
  if (groupId === "battery") {
    return { tab: "overview", perfView: "overview" };
  }
  if (groupId === "quota" || groupId.startsWith("quota:")) {
    return { tab: "quota" };
  }
  return null;
}

function ringArcPath(cx: number, cy: number, r: number, percent: number) {
  const clamped = Math.max(0.4, Math.min(99.9, percent));
  const angle = (clamped / 100) * 2 * Math.PI - Math.PI / 2;
  const startX = cx;
  const startY = cy - r;
  const endX = cx + r * Math.cos(angle);
  const endY = cy + r * Math.sin(angle);
  const largeArc = clamped > 50 ? 1 : 0;
  return `M ${startX.toFixed(3)} ${startY.toFixed(3)} A ${r} ${r} 0 ${largeArc} 1 ${endX.toFixed(3)} ${endY.toFixed(3)}`;
}

function BatteryPill({ battery }: { battery: BatteryObservation | null }) {
  if (battery?.present === false) {
    return (
      <span className="island-battery-pill is-ac" aria-hidden="true">
        <Plug size={11} strokeWidth={2} />
      </span>
    );
  }
  const rawPercent =
    battery?.percent != null &&
    Number.isFinite(battery.percent) &&
    battery.percent >= 0 &&
    battery.percent <= 100
      ? Math.round(battery.percent)
      : null;
  const pct = rawPercent ?? 0;
  const charging = battery?.charging === true;
  const low = !charging && !battery?.pluggedIn && rawPercent != null && pct <= 20;
  const label = rawPercent === null ? "—" : `${pct}`;
  const toneClass = charging ? " is-charging" : low ? " is-low" : "";
  const radius = 7.8;

  return (
    <span
      className={`island-battery-pill${toneClass}${rawPercent === null ? " is-empty" : ""}`}
      aria-hidden="true"
    >
      <svg
        className="island-battery-svg"
        width="20"
        height="20"
        viewBox="0 0 20 20"
        shapeRendering="geometricPrecision"
      >
        <circle
          className="island-battery-track"
          cx="10"
          cy="10"
          r={radius}
          fill="none"
          strokeWidth="2.1"
        />
        {rawPercent !== null && pct >= 99.6 && (
          <circle
            className="island-battery-fill"
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            strokeWidth="2.1"
          />
        )}
        {rawPercent !== null && pct > 0 && pct < 99.6 && (
          <path
            className="island-battery-fill"
            d={ringArcPath(10, 10, radius, pct)}
            fill="none"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        )}
      </svg>
      <span
        className={`island-battery-text${label.length >= 3 ? " is-hundred" : ""}`}
      >
        {label}
      </span>
      {charging && (
        <svg
          className="island-battery-bolt"
          width="7"
          height="8"
          viewBox="0 0 8 9"
        >
          <path d="M4.8.4 1.2 4.8h2.2L2.8 8.6 6.8 4H4.5Z" />
        </svg>
      )}
    </span>
  );
}

function hardwarePercent(
  id: "cpu" | "gpu" | "memory",
  snapshot: IslandSnapshot | null,
  now: number,
): number | null {
  const sample = currentSample(snapshot, now);
  const settings = snapshot?.collection.settings;
  if (!sample || !settings) return null;
  if (id === "cpu") {
    return settings.cpu &&
      sample.cpuPercent != null &&
      Number.isFinite(sample.cpuPercent) &&
      sample.cpuPercent >= 0 &&
      sample.cpuPercent <= 100
      ? sample.cpuPercent
      : null;
  }
  if (id === "gpu") {
    const values =
      sample.gpus
        ?.map((gpu) => gpu.utilizationPercent)
        .filter(
          (v): v is number =>
            v != null && Number.isFinite(v) && v >= 0 && v <= 100,
        ) ?? [];
    return settings.gpu && values.length ? Math.max(...values) : null;
  }
  return settings.ram &&
    sample.memoryUsedBytes != null &&
    Number.isFinite(sample.memoryUsedBytes) &&
    sample.memoryUsedBytes >= 0 &&
    sample.memoryTotalBytes != null &&
    Number.isFinite(sample.memoryTotalBytes) &&
    sample.memoryTotalBytes > 0
    ? Math.min(100, (100 * sample.memoryUsedBytes) / sample.memoryTotalBytes)
    : null;
}

function MiniMeterRing({
  id,
  percent,
}: {
  id: "cpu" | "gpu" | "memory";
  percent: number | null;
}) {
  const radius = 7.8;
  const clamped =
    percent != null && Number.isFinite(percent)
      ? Math.max(0, Math.min(100, percent))
      : null;
  const tone =
    id === "cpu"
      ? "var(--perf-cpu)"
      : id === "gpu"
        ? "var(--perf-gpu)"
        : "var(--perf-ram)";
  const glyphPath =
    id === "cpu"
      ? "M12.2 8.18A2.5 2.9 0 1 0 12.2 11.82"
      : id === "gpu"
        ? "M12.2 8.18A2.5 2.9 0 1 0 12.45 11.4V10.1H10.4"
        : "M7.35 12.65V7.35L10 10.45L12.65 7.35V12.65";

  return (
    <span
      className="island-meter-ring"
      style={{ "--meter-tone": tone } as CSSProperties}
      aria-hidden="true"
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        shapeRendering="geometricPrecision"
      >
        <circle
          className="island-meter-track"
          cx="10"
          cy="10"
          r={radius}
          fill="none"
          strokeWidth="2.1"
        />
        {clamped !== null && clamped >= 99.6 && (
          <circle
            className="island-meter-fill"
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            strokeWidth="2.1"
          />
        )}
        {clamped !== null && clamped > 0 && clamped < 99.6 && (
          <path
            className="island-meter-fill"
            d={ringArcPath(10, 10, radius, clamped)}
            fill="none"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        )}
        <path
          className="island-meter-letter-path"
          d={glyphPath}
          fill="none"
          strokeWidth={id === "memory" ? "1.35" : "1.45"}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export function CompactFocusPill({
  remaining,
  totalSeconds,
  onClick,
}: {
  remaining: number;
  totalSeconds: number;
  onClick?: () => void;
}) {
  const radius = 7.6;
  const safeTotal = Math.max(remaining, totalSeconds, 1);
  const pct = Math.max(0, Math.min(100, (remaining / safeTotal) * 100));
  const label = focusCompactMinutes(remaining);
  const title = `专注计时中 · 剩余 ${label}`;
  const ariaLabel = `专注计时中，剩余 ${label}`;
  const body = (
    <>
      <svg
        className="island-compact-focus-svg"
        width="18"
        height="18"
        viewBox="0 0 20 20"
        shapeRendering="geometricPrecision"
        aria-hidden="true"
      >
        <circle
          className="island-compact-focus-track"
          cx="10"
          cy="10"
          r={radius}
          fill="none"
          strokeWidth="2.2"
        />
        {pct >= 99.6 && (
          <circle
            className="island-compact-focus-fill"
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            strokeWidth="2.2"
          />
        )}
        {pct > 0 && pct < 99.6 && (
          <path
            className="island-compact-focus-fill"
            d={ringArcPath(10, 10, radius, pct)}
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        )}
        <circle className="island-compact-focus-dot" cx="10" cy="10" r="2.1" />
      </svg>
      <span>{label}</span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className="island-compact-focus is-clickable"
        title={title}
        aria-label={ariaLabel}
        onClick={onClick}
      >
        {body}
      </button>
    );
  }

  return (
    <span className="island-compact-focus" title={title} aria-label={ariaLabel}>
      {body}
    </span>
  );
}

export function WidgetStrip({
  preferences,
  snapshot,
  editable = false,
  visible = true,
  onNavigate,
}: {
  preferences: IslandPreferences;
  snapshot: IslandSnapshot | null;
  editable?: boolean;
  visible?: boolean;
  onNavigate?: (target: WidgetNavigateTarget) => void;
}) {
  const groups = groupedWidgets(preferences.widgets);
  const showCpuFrequency = visible && preferences.verboseWidgets !== false && preferences.widgets.includes("cpu")
    && !!snapshot?.collection.settings.enabled && !!snapshot.collection.settings.cpu;
  const frequency = useCpuFrequency(showCpuFrequency);
  if (!groups.length) return null;
  const now = Date.now();
  return (
    <div
      className={`island-widgets layout-${preferences.widgetLayout}`}
      aria-label="常驻组件"
    >
      {groups.map((group) => {
        const ioKind =
          group.id === "network" || group.id === "disk" ? group.id : null;
        const paired = ioKind !== null && preferences.verboseWidgets !== false;
        const ioTotal =
          ioKind !== null && !paired
            ? combinedIoRate(ioKind, snapshot, now)
            : null;
        const rows: WidgetId[] =
          group.id === "network"
            ? ["networkUp", "networkDown"]
            : group.id === "disk"
              ? ["diskRead", "diskWrite"]
              : group.widgets;
        const values = rows.map((id) => ({
          id,
          value: widgetValue(id, snapshot, now, preferences),
          detail: id === "cpu" ? (showCpuFrequency ? compactCpuFrequency(frequency, now) : null)
            : widgetDetail(id, snapshot, now, preferences),
        }));
        const label =
          group.id === "network"
            ? "网络"
            : group.id === "disk"
              ? "磁盘"
              : widgetLabels[group.dragId];
        if (group.id.startsWith("quota:")) {
          const provider = group.id.slice(6) as QuotaProvider;
          const detail = providerQuota(
            snapshot?.quota,
            provider,
            preferences.quotaWindows[provider],
            now,
          );
          const ringCard = providerRingCard(snapshot?.quota, provider, now);
          const fallbackBrand: QuotaRingBrand =
            provider === "antigravity" ||
            provider === "cursor" ||
            provider === "codex" ||
            provider === "qoder" ||
            provider === "opencode-go"
              ? provider
              : "generic";
          const displayValue = detail
            ? `${detail.stale ? "上次 " : ""}${Math.round(detail.remaining)}%`
            : "—";
          const fallbackRings = [
            {
              id: `${provider}:empty`,
              label: "",
              fullName: "",
              remaining: 0,
              color: "#8e8e93",
              resetsAt: null,
              stale: false,
            },
          ];
          const showLabels = preferences.compactQuotaLabels === true;
          const canNavigate = !editable && !!onNavigate;
          const providerClassName = `${
            showLabels
              ? "island-widget island-provider-ring-widget"
              : "island-widget island-provider-ring-only"
          }${canNavigate ? " is-clickable" : ""}`;
          const providerTitle = `${provider === "codex" ? "ChatGPT" : providerLabels[provider]} · ${detail?.accountName ?? "账号未识别"} · ${detail?.name ?? "暂无读数"} · ${detail ? `剩余 ${Math.round(detail.remaining)}%` : "暂无读数"} · ${resetLabel(detail, now)}`;
          const providerAriaLabel = `${provider === "codex" ? "ChatGPT" : providerLabels[provider]} 剩余 ${displayValue}，${detail?.name ?? "暂无读数"}，${resetLabel(detail, now)}`;
          const providerInner = (
            <>
              <ActivityRing
                rings={ringCard?.rings ?? fallbackRings}
                brand={ringCard?.brand ?? fallbackBrand}
                size={showLabels ? 24 : 28}
                compact
              />
              {showLabels && (
                <span className="island-provider-ring-copy">
                  <b>{provider === "codex" ? "ChatGPT" : providerLabels[provider]}</b>
                  <strong>{displayValue}</strong>
                </span>
              )}
            </>
          );
          if (canNavigate) {
            return (
              <button
                key={group.id}
                type="button"
                className={providerClassName}
                data-widget={group.dragId}
                data-widget-group={group.id}
                title={providerTitle}
                aria-label={providerAriaLabel}
                onClick={() => onNavigate({ tab: "quota" })}
              >
                {providerInner}
              </button>
            );
          }
          return (
            <span
              key={group.id}
              className={providerClassName}
              data-widget={group.dragId}
              data-widget-group={group.id}
              draggable={editable}
              onDragStart={(event) => {
                if (!editable) return;
                event.dataTransfer.setData(widgetMime, group.dragId);
                event.dataTransfer.effectAllowed = "move";
              }}
              title={providerTitle}
              aria-label={providerAriaLabel}
            >
              {providerInner}
            </span>
          );
        }
        const summaryRing =
          group.id === "quota" ? summaryRingCard(snapshot?.quota, now) : null;
        const pureSummaryRing =
          group.id === "quota" &&
          !!summaryRing &&
          preferences.compactQuotaLabels !== true;
        const battery =
          group.id === "battery" ? batteryStatus(snapshot, now) : null;
        const meterId =
          group.id === "cpu" || group.id === "gpu" || group.id === "memory"
            ? group.id
            : null;
        const meterPercent = meterId
          ? hardwarePercent(meterId, snapshot, now)
          : null;
        const titleText =
          group.id === "quota"
            ? (() => {
                const q = quotaSummary(snapshot?.quota, now);
                return q
                  ? `${q.provider} · ${q.name} · ${q.stale ? "上次读数" : "当前读数"} · 剩余 ${q.remaining}%`
                  : "暂无额度读数";
              })()
            : group.id === "battery"
              ? `电量 ${values[0].value}`
              : group.id === "gpu"
                ? "GPU 占用（最高适配器）"
                : ioTotal !== null
                  ? group.id === "network"
                    ? "网络总速率（上传 + 下载）"
                    : "磁盘总速率（读取 + 写入）"
                  : label;
        const navTarget =
          !editable && onNavigate ? widgetNavigateTarget(group.id) : null;
        const itemClassName = `island-widget${paired ? " island-widget-pair" : ""}${ioTotal !== null ? " island-widget-io-total" : ""}${meterId ? " island-widget-meter" : ""}${group.id === "battery" ? " island-widget-battery" : ""}${pureSummaryRing ? " island-provider-ring-only" : ""}${navTarget ? " is-clickable" : ""}`;
        const itemAriaLabel =
          ioTotal !== null
            ? `${group.id === "network" ? "网络总速率" : "磁盘总速率"} ${ioTotal}`
            : values
                .map(
                  ({ id, value, detail }) =>
                    `${widgetLabels[id]} ${value}${detail ? ` ${detail}` : ""}`,
                )
                .join("，");
        const itemBody = (
          <>
            {group.id === "battery" ? (
              <BatteryPill battery={battery} />
            ) : group.id === "quota" ? (
              summaryRing ? (
                <ActivityRing
                  rings={summaryRing.rings}
                  brand={summaryRing.brand}
                  size={pureSummaryRing ? 28 : 22}
                  compact
                />
              ) : (
                <Gauge size={16} aria-hidden="true" />
              )
            ) : meterId ? (
              <MiniMeterRing id={meterId} percent={meterPercent} />
            ) : ioTotal !== null ? (
              group.id === "network" ? (
                <ArrowUpDown size={13} aria-hidden="true" />
              ) : (
                <HardDrive size={13} aria-hidden="true" />
              )
            ) : paired ? null : (
              <span>{label}</span>
            )}
            {paired ? (
              <span className="island-widget-values">
                {values.map(({ id, value }) => (
                  <span
                    className="island-widget-row"
                    data-direction={id}
                    title={widgetLabels[id]}
                    key={id}
                  >
                    {group.id === "disk" ? (
                      <span
                        className="island-widget-io-tag"
                        aria-hidden="true"
                      >
                        {id === "diskRead" ? "R" : "W"}
                      </span>
                    ) : id === "networkUp" ? (
                      <ArrowUp size={9} aria-hidden="true" />
                    ) : (
                      <ArrowDown size={9} aria-hidden="true" />
                    )}
                    <strong>{value}</strong>
                  </span>
                ))}
              </span>
            ) : ioTotal !== null ? (
              <strong>{ioTotal}</strong>
            ) : group.id === "battery" || pureSummaryRing ? null : meterId ? (
              <span className="island-widget-meter-values">
                <strong>{values[0].value}</strong>
                {values[0].detail && (
                  <small className="island-widget-detail">
                    {values[0].detail}
                  </small>
                )}
              </span>
            ) : (
              <strong>{values[0].value}</strong>
            )}
          </>
        );
        if (navTarget) {
          return (
            <button
              key={group.id}
              type="button"
              className={itemClassName}
              data-widget={group.dragId}
              data-widget-group={group.id}
              title={titleText}
              aria-label={itemAriaLabel}
              onClick={() => onNavigate?.(navTarget)}
            >
              {itemBody}
            </button>
          );
        }
        return (
          <span
            className={itemClassName}
            data-widget={group.dragId}
            data-widget-group={group.id}
            draggable={editable}
            onDragStart={(event) => {
              if (!editable) return;
              event.dataTransfer.setData(widgetMime, group.dragId);
              event.dataTransfer.effectAllowed = "move";
            }}
            key={group.id}
            title={titleText}
            aria-label={itemAriaLabel}
          >
            {itemBody}
          </span>
        );
      })}
    </div>
  );
}
