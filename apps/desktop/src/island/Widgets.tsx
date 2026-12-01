import { ArrowDown, ArrowUp, HardDrive, Network } from "lucide-react";
import {
  groupedWidgets,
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
          value: widgetValue(id, snapshot, Date.now()),
        }));
        const label =
          group.id === "network"
            ? "网络"
            : group.id === "disk"
              ? "磁盘"
              : widgetLabels[group.dragId];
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
            title={group.id === "gpu" ? "GPU 占用（最高适配器）" : label}
            aria-label={values
              .map(({ id, value }) => `${widgetLabels[id]} ${value}`)
              .join("，")}
          >
            {group.id === "network" ? (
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
