import { useEffect, useState, type DragEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import Island from "./Island";
import { Slider } from "../components/ui/Slider";
import { Switch } from "@tracel/timeline/desktop/components/ui/Switch";
import { ArrowDown, ArrowUp, GripVertical, X } from "lucide-react";
import {
  parseWidgetId,
  reorderWidget,
  widgetIds,
  widgetLabels,
  widgetMime,
  type WidgetId,
} from "./model";
import {
  islandNative,
  useIslandPreferences,
  useIslandSnapshot,
} from "./useIsland";
import "./island.css";

export default function IslandSettings({
  onNavigate,
}: {
  onNavigate: (page: "timeline" | "quota" | "metrics" | "island") => void;
}) {
  const {
    preferences,
    change,
    error: preferenceError,
  } = useIslandPreferences();
  const { snapshot } = useIslandSnapshot();
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previewAttached, setPreviewAttached] = useState(false);
  const [previewHeight, setPreviewHeight] = useState(240);
  useEffect(() => {
    if (!islandNative) return;
    let active = true;
    const read = () => {
      void invoke<boolean>("island_is_open")
        .then((value) => {
          if (active) setOpened(value);
        })
        .catch(() => {
          if (active) setError("无法读取灵动岛状态");
        });
    };
    read();
    const timer = setInterval(read, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  const toggle = async () => {
    setBusy(true);
    setError("");
    try {
      await invoke(
        opened ? "island_close" : "island_open",
        opened
          ? {}
          : {
              dock: preferences.dock,
              width: preferences.width,
            },
      );
      setOpened(!opened);
    } catch (reason) {
      setError(`无法${opened ? "关闭" : "开启"}灵动岛：${String(reason)}`);
    } finally {
      setBusy(false);
    }
  };
  const moveWidget = (index: number, step: number) => {
    const next = [...preferences.widgets],
      target = index + step;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    change({ ...preferences, widgets: next });
  };
  const dragWidget = (event: DragEvent, id: WidgetId) => {
    event.dataTransfer.setData(widgetMime, id);
    event.dataTransfer.effectAllowed = "copyMove";
  };
  return (
    <main className="island-settings">
      <header className="island-settings-head">
        <h1>灵动岛</h1>
        <button
          className={`island-launch${opened ? " is-open" : ""}`}
          disabled={!islandNative || busy}
          onClick={() => void toggle()}
        >
          {busy ? "请稍候…" : opened ? "关闭" : "开启"}
        </button>
      </header>
      <div
        className="island-preview-scene"
        aria-label="灵动岛预览"
        style={{ height: Math.max(280, previewHeight + 72) }}
      >
        <div className="island-preview-controls" aria-label="预览形态">
          <button
            aria-pressed={!previewAttached}
            onClick={() => setPreviewAttached(false)}
          >
            悬浮
          </button>
          <button
            aria-pressed={previewAttached}
            onClick={() => setPreviewAttached(true)}
          >
            贴边
          </button>
        </div>
        <div className={`island-preview-stage dock-${preferences.dock}`}>
          <Island
            attachment={previewAttached ? preferences.dock : null}
            preferences={preferences}
            snapshot={snapshot}
            preview
            onResize={async (size) => setPreviewHeight(size.height)}
            onOpenMain={onNavigate}
            onSizeChange={(size) =>
              change({ ...preferences, width: size.width })
            }
            onWidgetsChange={(widgets) => change({ ...preferences, widgets })}
          />
        </div>
      </div>
      <div className="island-options">
        {([["width", "宽度", 340, 800, 10]] as const).map(
          ([key, label, min, max, step]) => (
            <section className="island-option-row" key={key}>
              <h2 id={`island-${key}-label`}>{label}</h2>
              <div className="island-padding-control">
                <Slider
                  aria-labelledby={`island-${key}-label`}
                  min={min}
                  max={max}
                  step={step}
                  value={[preferences[key]]}
                  onValueChange={([value]) =>
                    change({ ...preferences, [key]: value })
                  }
                />
                <span>{preferences[key]} px</span>
              </div>
            </section>
          ),
        )}
        <section className="island-option-row">
          <h2 id="island-padding-label">内边距</h2>
          <div className="island-padding-control">
            <Slider
              aria-labelledby="island-padding-label"
              min={12}
              max={32}
              step={1}
              value={[preferences.padding]}
              onValueChange={([padding]) => change({ ...preferences, padding })}
            />
            <span>{preferences.padding} px</span>
          </div>
        </section>
        <section className="island-option-row">
          <h2>外观</h2>
          <div className="island-segmented">
            {(
              [
                ["midnight", "深色"],
                ["cream", "浅色"],
              ] as const
            ).map(([theme, label]) => (
              <button
                key={theme}
                aria-pressed={preferences.theme === theme}
                onClick={() => change({ ...preferences, theme })}
              >
                {label}
              </button>
            ))}
          </div>
        </section>
        <section className="island-option-row">
          <h2 id="island-glass-label">磨砂玻璃</h2>
          <Switch
            aria-labelledby="island-glass-label"
            checked={preferences.glass}
            onCheckedChange={(glass) => change({ ...preferences, glass })}
          />
        </section>
        <section className="island-option-row">
          <h2 id="island-shader-label">动态背景</h2>
          <Switch
            aria-labelledby="island-shader-label"
            checked={preferences.shader}
            onCheckedChange={(shader) => change({ ...preferences, shader })}
          />
        </section>
        {preferences.shader && (
          <section className="island-option-row">
            <h2 id="island-shader-blur-label">背景模糊</h2>
            <div className="island-padding-control">
              <Slider
                aria-labelledby="island-shader-blur-label"
                min={0}
                max={32}
                step={1}
                value={[preferences.shaderBlur]}
                onValueChange={([shaderBlur]) =>
                  change({ ...preferences, shaderBlur })
                }
              />
              <span>{preferences.shaderBlur} px</span>
            </div>
          </section>
        )}
        {(preferences.shader || preferences.glass) && (
          <section className="island-option-row">
            <h2 id="island-overlay-blur-label">叠层模糊</h2>
            <div className="island-padding-control">
              <Slider
                aria-labelledby="island-overlay-blur-label"
                min={0}
                max={32}
                step={1}
                value={[preferences.overlayBlur]}
                onValueChange={([overlayBlur]) =>
                  change({ ...preferences, overlayBlur })
                }
              />
              <span>{preferences.overlayBlur} px</span>
            </div>
          </section>
        )}
        <section className="island-option-row">
          <h2>位置</h2>
          <div className="island-segmented">
            <button
              aria-pressed={preferences.dock === "top"}
              onClick={() => change({ ...preferences, dock: "top" })}
            >
              顶部
            </button>
            <button
              aria-pressed={preferences.dock === "bottom"}
              onClick={() => change({ ...preferences, dock: "bottom" })}
            >
              底部
            </button>
          </div>
        </section>
      </div>
      <section
        className="island-widget-settings"
        aria-labelledby="island-widget-title"
      >
        <div className="island-widget-settings-head">
          <h2 id="island-widget-title">收起时显示</h2>
          <div className="island-segmented" aria-label="组件布局">
            <button
              aria-pressed={preferences.widgetLayout === "inline"}
              onClick={() => change({ ...preferences, widgetLayout: "inline" })}
            >
              横排
            </button>
            <button
              aria-pressed={preferences.widgetLayout === "stacked"}
              onClick={() =>
                change({ ...preferences, widgetLayout: "stacked" })
              }
            >
              紧凑
            </button>
          </div>
        </div>
        <div className="island-widget-palette" aria-label="可添加组件">
          {widgetIds.map((id) => (
            <button
              key={id}
              draggable
              onDragStart={(event) => dragWidget(event, id)}
              aria-pressed={preferences.widgets.includes(id)}
              title="拖入预览，或点击添加"
              onClick={() =>
                change({
                  ...preferences,
                  widgets: preferences.widgets.includes(id)
                    ? preferences.widgets.filter((widget) => widget !== id)
                    : [...preferences.widgets, id],
                })
              }
            >
              <GripVertical size={12} aria-hidden="true" />
              {widgetLabels[id]}
            </button>
          ))}
        </div>
        {preferences.widgets.length > 0 && (
          <ol className="island-widget-order" aria-label="组件顺序">
            {preferences.widgets.map((id, index) => (
              <li
                key={id}
                draggable
                onDragStart={(event) => dragWidget(event, id)}
                onDragOver={(event) => {
                  if (event.dataTransfer.types.includes(widgetMime))
                    event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const dragged = parseWidgetId(
                    event.dataTransfer.getData(widgetMime),
                  );
                  if (dragged) {
                    const next = preferences.widgets.includes(dragged)
                      ? reorderWidget(preferences.widgets, dragged, id)
                      : [
                          ...preferences.widgets.slice(0, index),
                          dragged,
                          ...preferences.widgets.slice(index),
                        ];
                    change({ ...preferences, widgets: next });
                  }
                }}
              >
                <GripVertical size={13} aria-hidden="true" />
                <span>{widgetLabels[id]}</span>
                <button
                  aria-label={`上移${widgetLabels[id]}`}
                  disabled={index === 0}
                  onClick={() => moveWidget(index, -1)}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  aria-label={`下移${widgetLabels[id]}`}
                  disabled={index === preferences.widgets.length - 1}
                  onClick={() => moveWidget(index, 1)}
                >
                  <ArrowDown size={13} />
                </button>
                <button
                  aria-label={`移除${widgetLabels[id]}`}
                  onClick={() =>
                    change({
                      ...preferences,
                      widgets: preferences.widgets.filter(
                        (widget) => widget !== id,
                      ),
                    })
                  }
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>
      {(error || preferenceError) && (
        <p className="island-settings-error" role="alert">
          {error || preferenceError}
        </p>
      )}
    </main>
  );
}
