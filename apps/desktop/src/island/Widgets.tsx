import {
  widgetLabels,
  widgetValue,
  widgetMime,
  type IslandPreferences,
  type IslandSnapshot,
  type WidgetId,
} from "./model";

const shortLabels: Record<WidgetId, string> = {
  cpu: "CPU",
  gpu: "GPU",
  memory: "内存",
  networkDown: "网↓",
  networkUp: "网↑",
  diskRead: "盘读",
  diskWrite: "盘写",
};

export function WidgetStrip({
  preferences,
  snapshot,
  editable = false,
}: {
  preferences: IslandPreferences;
  snapshot: IslandSnapshot | null;
  editable?: boolean;
}) {
  if (!preferences.widgets.length) return null;
  return (
    <div
      className={`island-widgets layout-${preferences.widgetLayout}`}
      aria-label="常驻组件"
    >
      {preferences.widgets.map((id) => {
        const value = widgetValue(id, snapshot, Date.now());
        return (
          <span
            className="island-widget"
            data-widget={id}
            draggable={editable}
            onDragStart={(event) => {
              if (!editable) return;
              event.dataTransfer.setData(widgetMime, id);
              event.dataTransfer.effectAllowed = "move";
            }}
            key={id}
            title={id === "gpu" ? "GPU 占用（最高适配器）" : widgetLabels[id]}
            aria-label={`${widgetLabels[id]} ${value}`}
          >
            <span>{shortLabels[id]}</span>
            <strong>{value}</strong>
          </span>
        );
      })}
    </div>
  );
}
