import {
  quotaProviders,
  providerLabels,
  providerWindows,
} from "./quotaWidgets";
import {
  layoutPresets,
  applyPreset,
  restoreLayout,
  matchesPreset,
} from "./presets";
import { useEffect, useState, type DragEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import Island from "./Island";
import { Slider } from "../components/ui/Slider";
import { Switch } from "@tracel/timeline/desktop/components/ui/Switch";
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  X,
  Cpu,
  MemoryStick,
  Network,
  HardDrive,
  Battery,
  Gauge,
} from "lucide-react";
import {
  parseWidgetId,
  reorderWidgetGroup,
  groupedWidgets,
  groupMembers,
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

const palette = [
  { id: "cpu", label: "CPU", Icon: Cpu },
  { id: "gpu", label: "GPU", Icon: Cpu },
  { id: "memory", label: "RAM", Icon: MemoryStick },
  { id: "battery", label: "电量", Icon: Battery },
  { id: "quota", label: "Quota 用量", Icon: Gauge },
  { id: "networkUp", label: "网络", Icon: Network },
  { id: "diskWrite", label: "磁盘", Icon: HardDrive },
] as const;
const groupLabel = (id: WidgetId) =>
  palette.find((item) => groupMembers(item.id).includes(id))?.label ??
  widgetLabels[id];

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
  const groups = groupedWidgets(preferences.widgets);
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
    const target = index + step;
    if (target < 0 || target >= groups.length) return;
    const before =
      step < 0 ? groups[target].dragId : groups[target + 1]?.dragId;
    change({
      ...preferences,
      widgets: reorderWidgetGroup(
        preferences.widgets,
        groups[index].dragId,
        before,
      ),
    });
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
      <section className="island-presets" aria-label="场景预设">
        <div className="island-presets-head">
          <h2>场景预设</h2>
          <button
            disabled={!preferences.previousLayout}
            title="可逐步恢复最近 8 次场景切换前的布局"
            onClick={() => change(restoreLayout(preferences))}
          >
            恢复上次布局
          </button>
        </div>
        <div className="island-preset-cards">
          {layoutPresets.map((preset) => (
            <button
              key={preset.id}
              aria-pressed={matchesPreset(preferences, preset.id)}
              onClick={() => change(applyPreset(preferences, preset.id))}
            >
              <strong>{preset.name}</strong>
              <span>{preset.description}</span>
            </button>
          ))}
        </div>
        <p>
          正在播放的音乐始终显示，麦克风状态同时保留。预设调整常驻组件；展开操作时保持当前页面。
        </p>
        <div className="island-automation-options">
          <label>
            <span>自动场景</span>
            <Switch
              checked={preferences.automatic}
              onCheckedChange={(automatic) =>
                change({ ...preferences, automatic })
              }
              aria-label="自动场景"
            />
          </label>
          <label>
            <span>音量、输出设备与电源变化提示</span>
            <Switch
              checked={preferences.eventHints}
              onCheckedChange={(eventHints) =>
                change({ ...preferences, eventHints })
              }
              aria-label="系统事件提示"
            />
          </label>
          <label>
            <span>同屏全屏应用时避让</span>
            <Switch
              checked={preferences.avoidFullscreen}
              onCheckedChange={(avoidFullscreen) =>
                change({ ...preferences, avoidFullscreen })
              }
              aria-label="全屏避让"
            />
          </label>
        </div>
      </section>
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
      <div
        className="island-preview-scene"
        aria-label="灵动岛预览"
        style={{ height: Math.max(280, previewHeight + 72) }}
      >
        <div
          className={`island-preview-stage dock-${preferences.dock}${previewAttached ? " is-attached" : ""}`}
        >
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
            onPreferencesChange={change}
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
          <h2 id="island-compact-media-label">暂停后保留音乐</h2>
          <Switch
            aria-labelledby="island-compact-media-label"
            checked={preferences.compactMedia}
            onCheckedChange={(compactMedia) =>
              change({ ...preferences, compactMedia, automatic: false })
            }
          />
        </section>
        <section className="island-option-row">
          <h2 id="island-lyrics-label">收起时显示歌词</h2>
          <Switch
            aria-labelledby="island-lyrics-label"
            checked={preferences.islandLyrics}
            onCheckedChange={(islandLyrics) =>
              change({ ...preferences, islandLyrics })
            }
          />
        </section>
        <section className="island-option-row">
          <h2 id="island-quota-labels-label">收起时额度显示文字标签</h2>
          <Switch
            aria-labelledby="island-quota-labels-label"
            checked={preferences.compactQuotaLabels}
            onCheckedChange={(compactQuotaLabels) =>
              change({ ...preferences, compactQuotaLabels })
            }
          />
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
          {palette.map(({ id, label, Icon }) => (
            <button
              key={id}
              draggable
              onDragStart={(event) => dragWidget(event, id)}
              aria-pressed={groupMembers(id).some((member) =>
                preferences.widgets.includes(member),
              )}
              title="拖入预览，或点击添加"
              onClick={() =>
                change({
                  ...preferences,
                  widgets: groupMembers(id).some((member) =>
                    preferences.widgets.includes(member),
                  )
                    ? preferences.widgets.filter(
                        (widget) => !groupMembers(id).includes(widget),
                      )
                    : [...preferences.widgets, ...groupMembers(id)],
                })
              }
            >
              <Icon size={14} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        {preferences.widgets.length > 0 && (
          <ol className="island-widget-order" aria-label="组件顺序">
            {groups.map(({ dragId: id }, index) => (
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
                    const base = [
                      ...new Set([
                        ...preferences.widgets,
                        ...groupMembers(dragged),
                      ]),
                    ];
                    const next = reorderWidgetGroup(base, dragged, id);
                    change({ ...preferences, widgets: next });
                  }
                }}
              >
                <GripVertical size={13} aria-hidden="true" />
                <span>{groupLabel(id)}</span>
                <button
                  aria-label={`上移${groupLabel(id)}`}
                  disabled={index === 0}
                  onClick={() => moveWidget(index, -1)}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  aria-label={`下移${groupLabel(id)}`}
                  disabled={index === groups.length - 1}
                  onClick={() => moveWidget(index, 1)}
                >
                  <ArrowDown size={13} />
                </button>
                <button
                  aria-label={`移除${groupLabel(id)}`}
                  onClick={() =>
                    change({
                      ...preferences,
                      widgets: preferences.widgets.filter(
                        (widget) => !groupMembers(id).includes(widget),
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
      <section
        className="island-quota-pins"
        aria-labelledby="island-quota-pins-title"
      >
        <div className="island-presets-head">
          <h2 id="island-quota-pins-title">独立 Quota 组件</h2>
          <button onClick={() => onNavigate("metrics")}>设置数据源</button>
        </div>
        <p>
          固定来源与窗口，跟随当前来源账号，显示已用比例和重置倒计时。暂无读数时保留为空。
        </p>
        {quotaProviders.map((provider) => {
          const id: WidgetId = `quota:${provider}`;
          const windows = [
            ...new Map(
              providerWindows(snapshot?.quota, provider).map((w) => [w.id, w]),
            ).values(),
          ];
          const selected = preferences.quotaWindows[provider] ?? "";
          const enabled = preferences.widgets.includes(id);
          return (
            <div className="island-quota-pin-row" key={provider}>
              <button
                aria-pressed={enabled}
                aria-label={`${enabled ? "取消固定" : "固定"}${providerLabels[provider]}额度`}
                onClick={() =>
                  change({
                    ...preferences,
                    widgets: enabled
                      ? preferences.widgets.filter((w) => w !== id)
                      : [...preferences.widgets, id],
                  })
                }
              >
                {providerLabels[provider]}
                <small>{enabled ? "已固定" : "添加"}</small>
              </button>
              <select
                aria-label={`${providerLabels[provider]}额度窗口`}
                value={selected}
                onChange={(event) =>
                  change({
                    ...preferences,
                    quotaWindows: {
                      ...preferences.quotaWindows,
                      [provider]: event.target.value,
                    },
                  })
                }
              >
                <option value="">自动选择最紧张窗口</option>
                {selected && !windows.some((w) => w.id === selected) && (
                  <option value={selected}>已固定窗口（当前不可用）</option>
                )}
                {windows.map((window) => (
                  <option value={window.id} key={window.id}>
                    {window.name}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </section>
      {(error || preferenceError) && (
        <p className="island-settings-error" role="alert">
          {error || preferenceError}
        </p>
      )}
    </main>
  );
}
