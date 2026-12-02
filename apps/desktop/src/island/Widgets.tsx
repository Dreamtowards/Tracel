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
import { ArrowDown, ArrowUp, Gauge, Plug } from "lucide-react";
import type { BatteryObservation } from "@tracel/timeline/desktop/platformTypes";
import {
  currentSample,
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
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const dashOffset =
    rawPercent === null ? circumference : circumference * (1 - pct / 100);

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
          strokeWidth="1.85"
        />
        {rawPercent !== null && pct > 0 && (
          <circle
            className="island-battery-fill"
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            transform="rotate(-90 10 10)"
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
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const clamped =
    percent != null && Number.isFinite(percent)
      ? Math.max(0, Math.min(100, percent))
      : null;
  const dashOffset =
    clamped === null ? circumference : circumference * (1 - clamped / 100);
  const tone =
    id === "cpu"
      ? "var(--perf-cpu)"
      : id === "gpu"
        ? "var(--perf-gpu)"
        : "var(--perf-ram)";
  const letter = id === "cpu" ? "C" : id === "gpu" ? "G" : "M";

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
          strokeWidth="1.85"
        />
        {clamped !== null && clamped > 0 && (
          <circle
            className="island-meter-fill"
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            transform="rotate(-90 10 10)"
          />
        )}
      </svg>
      <span className="island-meter-letter">{letter}</span>
    </span>
  );
}

export function WidgetStrip({
  preferences,
  snapshot,
  editable = false,
}: {
  preferences: IslandPreferences;
  snapshot: IslandSnapshot | null;
  editable?: boolean;
}) {
  const groups = groupedWidgets(preferences.widgets);
  if (!groups.length) return null;
  const now = Date.now();
  return (
    <div
      className={`island-widgets layout-${preferences.widgetLayout}`}
      aria-label="常驻组件"
    >
      {groups.map((group) => {
        const paired = group.id === "network" || group.id === "disk";
        const rows: WidgetId[] =
          group.id === "network"
            ? ["networkUp", "networkDown"]
            : group.id === "disk"
              ? ["diskRead", "diskWrite"]
              : group.widgets;
        const values = rows.map((id) => ({
          id,
          value: widgetValue(id, snapshot, now, preferences),
          detail: widgetDetail(id, snapshot, now, preferences),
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
          return (
            <span
              key={group.id}
              className={
                showLabels
                  ? "island-widget island-provider-ring-widget"
                  : "island-widget island-provider-ring-only"
              }
              data-widget={group.dragId}
              data-widget-group={group.id}
              draggable={editable}
              onDragStart={(event) => {
                if (!editable) return;
                event.dataTransfer.setData(widgetMime, group.dragId);
                event.dataTransfer.effectAllowed = "move";
              }}
              title={`${provider === "codex" ? "ChatGPT" : providerLabels[provider]} · ${detail?.accountName ?? "账号未识别"} · ${detail?.name ?? "暂无读数"} · ${detail ? `剩余 ${Math.round(detail.remaining)}%` : "暂无读数"} · ${resetLabel(detail, now)}`}
              aria-label={`${provider === "codex" ? "ChatGPT" : providerLabels[provider]} 剩余 ${displayValue}，${detail?.name ?? "暂无读数"}，${resetLabel(detail, now)}`}
            >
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
                : label;
        return (
          <span
            className={`island-widget${paired ? " island-widget-pair" : ""}${meterId ? " island-widget-meter" : ""}${group.id === "battery" ? " island-widget-battery" : ""}${pureSummaryRing ? " island-provider-ring-only" : ""}`}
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
            aria-label={values
              .map(
                ({ id, value, detail }) =>
                  `${widgetLabels[id]} ${value}${detail ? ` ${detail}` : ""}`,
              )
              .join("，")}
          >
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
          </span>
        );
      })}
    </div>
  );
}
