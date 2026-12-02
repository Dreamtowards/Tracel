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
import {
  ArrowDown,
  ArrowUp,
  HardDrive,
  Network,
  Battery,
  BatteryCharging,
  Gauge,
} from "lucide-react";
import {
  groupedWidgets,
  batteryStatus,
  quotaSummary,
  widgetLabels,
  widgetValue,
  widgetMime,
  type IslandPreferences,
  type WidgetId,
  type IslandSnapshot,
} from "./model";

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
          value: widgetValue(id, snapshot, Date.now(), preferences),
        }));
        const label =
          group.id === "network"
            ? "网络"
            : group.id === "disk"
              ? "磁盘"
              : widgetLabels[group.dragId];
        if (group.id.startsWith("quota:")) {
          const provider = group.id.slice(6) as QuotaProvider;
          const now = Date.now();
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
          group.id === "quota"
            ? summaryRingCard(snapshot?.quota, Date.now())
            : null;
        const pureSummaryRing =
          group.id === "quota" &&
          !!summaryRing &&
          preferences.compactQuotaLabels !== true;
        return (
          <span
            className={`island-widget${paired ? " island-widget-pair" : ""}${pureSummaryRing ? " island-provider-ring-only" : ""}`}
            data-widget={group.dragId}
            data-widget-group={group.id}
            draggable={editable}
            onDragStart={(event) => {
              if (!editable) return;
              event.dataTransfer.setData(widgetMime, group.dragId);
              event.dataTransfer.effectAllowed = "move";
            }}
            key={group.id}
            title={
              group.id === "quota"
                ? (() => {
                    const q = quotaSummary(snapshot?.quota, Date.now());
                    return q
                      ? `${q.provider} · ${q.name} · ${q.stale ? "上次读数" : "当前读数"} · 剩余 ${q.remaining}%`
                      : "暂无额度读数";
                  })()
                : group.id === "gpu"
                  ? "GPU 占用（最高适配器）"
                  : label
            }
            aria-label={values
              .map(({ id, value }) => `${widgetLabels[id]} ${value}`)
              .join("，")}
          >
            {group.id === "battery" ? (
              batteryStatus(snapshot, Date.now())?.charging ? (
                <BatteryCharging size={17} aria-hidden="true" />
              ) : (
                <Battery size={17} aria-hidden="true" />
              )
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
            ) : group.id === "network" ? (
              <Network
                className="island-widget-symbol"
                size={17}
                strokeWidth={1.7}
                aria-hidden="true"
              />
            ) : group.id === "disk" ? (
              <HardDrive
                className="island-widget-symbol"
                size={18}
                strokeWidth={1.7}
                aria-hidden="true"
              />
            ) : (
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
                    {id === "networkUp" || id === "diskWrite" ? (
                      <ArrowUp size={9} aria-hidden="true" />
                    ) : (
                      <ArrowDown size={9} aria-hidden="true" />
                    )}
                    <strong>{value}</strong>
                  </span>
                ))}
              </span>
            ) : pureSummaryRing ? null : (
              <strong>{values[0].value}</strong>
            )}
          </span>
        );
      })}
    </div>
  );
}
