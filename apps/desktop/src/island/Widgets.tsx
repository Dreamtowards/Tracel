import {
  providerQuota,
  providerLabels,
  resetLabel,
  type QuotaProvider,
} from "./quotaWidgets";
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
          const detail = providerQuota(
            snapshot?.quota,
            provider,
            preferences.quotaWindows[provider],
            Date.now(),
          );
          const value = values[0].value;
          return (
            <span
              key={group.id}
              className="island-widget island-provider-widget"
              data-widget={group.dragId}
              data-widget-group={group.id}
              draggable={editable}
              title={`${providerLabels[provider]} · ${detail?.accountName ?? "账号未识别"} · ${detail?.name ?? "暂无读数"} · ${resetLabel(detail, Date.now())}`}
              aria-label={`${providerLabels[provider]} 已用 ${value}，${detail?.name ?? "暂无读数"}，${resetLabel(detail, Date.now())}`}
            >
              <span className="island-provider-top">
                <b>{providerLabels[provider]}</b>
                <strong>{value}</strong>
              </span>
              <small>
                {detail?.name ? `${detail.name} · ` : ""}
                {resetLabel(detail, Date.now())}
              </small>
            </span>
          );
        }
        return (
          <span
            className={`island-widget${paired ? " island-widget-pair" : ""}`}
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
              <Gauge size={16} aria-hidden="true" />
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
            ) : (
              <strong>{values[0].value}</strong>
            )}
          </span>
        );
      })}
    </div>
  );
}
