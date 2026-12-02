import {
  quotaProviders,
  providerLabels,
  providerWindows,
} from "./quotaWidgets";
import { useCallback, useEffect, useState, type DragEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import Island from "./Island";
import { Slider } from "../components/ui/Slider";
import { Select } from "../components/ui/Select";
import { Switch } from "@tracel/timeline/desktop/components/ui/Switch";
import {
  ArrowLeft,
  ArrowRight,
  Battery,
  Cpu,
  ExternalLink,
  Gauge,
  GripVertical,
  HardDrive,
  LocateFixed,
  MemoryStick,
  Monitor,
  Network,
  X,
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

type MonitorInfo = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  isPrimary: boolean;
  hasMain: boolean;
  hasIsland: boolean;
};

type DisplayStatus = {
  open: boolean;
  suppressed: boolean;
  edge: "top" | "bottom" | "left" | "right" | null;
  islandX: number | null;
  islandY: number | null;
  monitors: MonitorInfo[];
};

type LocateOutcome = {
  suppressed: boolean;
  monitorLabel: string | null;
};

const AUTO_WINDOW = "__auto__";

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
  const [locateBusy, setLocateBusy] = useState(false);
  const [movingMonitor, setMovingMonitor] = useState<string | null>(null);
  const [displayStatus, setDisplayStatus] = useState<DisplayStatus | null>(
    null,
  );
  const [locateNote, setLocateNote] = useState("");
  const [error, setError] = useState("");
  const [previewAttached, setPreviewAttached] = useState(false);
  const [previewHeight, setPreviewHeight] = useState(220);
  const groups = groupedWidgets(preferences.widgets);

  const refreshStatus = useCallback(async () => {
    if (!islandNative) return;
    try {
      const open = await invoke<boolean>("island_is_open");
      setOpened(open);
    } catch {
      setError("无法读取灵动岛状态");
      return;
    }
    try {
      const status = await invoke<DisplayStatus>("island_display_status");
      setDisplayStatus(status);
      setOpened(status.open);
    } catch {
      // Optional in non-native test fixtures that only mock open/close.
    }
  }, []);

  useEffect(() => {
    if (!islandNative) return;
    let active = true;
    const poll = async () => {
      if (!active) return;
      await refreshStatus();
    };
    void poll();
    const timer = setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [refreshStatus]);

  useEffect(() => {
    if (!locateNote) return;
    const timer = setTimeout(() => setLocateNote(""), 4200);
    return () => clearTimeout(timer);
  }, [locateNote]);

  const toggle = async () => {
    setBusy(true);
    setError("");
    setLocateNote("");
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
      await refreshStatus();
    } catch (reason) {
      setError(`无法${opened ? "关闭" : "开启"}灵动岛：${String(reason)}`);
    } finally {
      setBusy(false);
    }
  };

  const locateIsland = async () => {
    if (!islandNative || !opened) return;
    setLocateBusy(true);
    setError("");
    try {
      const outcome = await invoke<LocateOutcome>("island_locate");
      const target = outcome.monitorLabel ?? "当前屏幕";
      setLocateNote(
        outcome.suppressed
          ? `灵动岛位于 ${target}（全屏应用避让中）`
          : `已在 ${target} 上高亮闪烁提示`,
      );
      await refreshStatus();
    } catch (reason) {
      setError(`无法定位灵动岛：${String(reason)}`);
    } finally {
      setLocateBusy(false);
    }
  };

  const moveToMonitor = async (monitor: MonitorInfo) => {
    if (!islandNative || !opened) return;
    setMovingMonitor(monitor.id);
    setError("");
    try {
      await invoke("island_move_to_monitor", {
        monitorId: monitor.id,
        dock: preferences.dock,
      });
      setLocateNote(`已移至 ${monitor.label}`);
      await refreshStatus();
    } catch (reason) {
      setError(`无法移动到 ${monitor.label}：${String(reason)}`);
    } finally {
      setMovingMonitor(null);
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

  const monitors = displayStatus?.monitors ?? [];
  const islandMonitor = monitors.find((m) => m.hasIsland);
  const suppressed = Boolean(opened && displayStatus?.suppressed);
  const islandDockPosition =
    displayStatus?.edge === "bottom" ||
    (!displayStatus?.edge &&
      ((displayStatus?.islandY ?? (preferences.dock === "bottom" ? 0.9 : 0.1)) >
        0.5))
      ? "bottom"
      : "top";

  return (
    <main className="island-settings">
      <header className="island-settings-head">
        <div className="island-settings-title">
          <div className="island-settings-title-row">
            <h1>灵动岛</h1>
            <span
              className={`island-status-badge${opened ? (suppressed ? " is-suppressed" : " is-active") : ""}`}
            >
              <i aria-hidden="true" />
              {opened
                ? suppressed
                  ? `全屏避让中${islandMonitor ? ` · ${islandMonitor.label}` : ""}`
                  : `运行中${islandMonitor ? ` · ${islandMonitor.label}` : ""}`
                : "未开启"}
            </span>
          </div>
          <p className="island-settings-subtitle">
            悬浮于桌面的实时信息胶囊，展示播放控制、系统性能与 AI 额度。
          </p>
        </div>
        <div className="island-head-actions">
          {opened && (
            <button
              type="button"
              className="island-locate-btn"
              disabled={!islandNative || locateBusy}
              onClick={() => void locateIsland()}
              title="让灵动岛闪烁高亮，方便在多屏环境中快速找到它"
            >
              <LocateFixed size={14} aria-hidden="true" />
              {locateBusy ? "定位中…" : "定位灵动岛"}
            </button>
          )}
          <button
            type="button"
            className={`island-launch${opened ? " is-open" : ""}`}
            disabled={!islandNative || busy}
            onClick={() => void toggle()}
          >
            {busy ? "请稍候…" : opened ? "关闭灵动岛" : "开启灵动岛"}
          </button>
        </div>
      </header>

      <section className="island-preview-card" aria-label="灵动岛预览">
        <div className="island-preview-toolbar">
          <div className="island-preview-heading">
            <span className="island-preview-title">实时预览</span>
            <span className="island-preview-tip">
              悬停展开交互 · 可拖入下方组件
            </span>
          </div>
          <div className="island-preview-toggles">
            <div className="island-segmented" aria-label="预览形态">
              <button
                type="button"
                aria-pressed={!previewAttached}
                onClick={() => setPreviewAttached(false)}
              >
                悬浮
              </button>
              <button
                type="button"
                aria-pressed={previewAttached}
                onClick={() => setPreviewAttached(true)}
              >
                贴边
              </button>
            </div>
            <div className="island-segmented" aria-label="停靠位置">
              <button
                type="button"
                aria-pressed={preferences.dock === "top"}
                onClick={() => change({ ...preferences, dock: "top" })}
              >
                顶部
              </button>
              <button
                type="button"
                aria-pressed={preferences.dock === "bottom"}
                onClick={() => change({ ...preferences, dock: "bottom" })}
              >
                底部
              </button>
            </div>
            <div className="island-segmented" aria-label="外观主题">
              {(
                [
                  ["midnight", "深色"],
                  ["cream", "浅色"],
                ] as const
              ).map(([theme, label]) => (
                <button
                  key={theme}
                  type="button"
                  aria-pressed={preferences.theme === theme}
                  onClick={() => change({ ...preferences, theme })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div
          className="island-preview-scene"
          style={{ height: Math.max(240, previewHeight + 64) }}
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
      </section>

      {monitors.length > 0 && (
        <section
          className="island-card island-monitors-card"
          aria-labelledby="island-monitors-title"
        >
          <div className="island-card-head">
            <div>
              <h2 id="island-monitors-title">屏幕与位置</h2>
              <p className="island-card-desc">
                {locateNote ||
                  (opened
                    ? suppressed
                      ? `当前位于 ${islandMonitor?.label ?? "屏幕"}，因检测到全屏应用已自动避让`
                      : `当前位于 ${islandMonitor?.label ?? "屏幕"} · 点击任意屏幕卡片可快速移至该屏幕`
                    : "开启后默认出现在当前窗口所在屏幕，可随时拖动或跨屏切换")}
              </p>
            </div>
            {opened && (
              <button
                type="button"
                className="island-ghost-btn"
                disabled={locateBusy}
                onClick={() => void locateIsland()}
              >
                <LocateFixed size={13} aria-hidden="true" />
                闪烁定位
              </button>
            )}
          </div>
          <div className="island-monitor-grid">
            {monitors.map((monitor) => {
              const canMove = opened && !movingMonitor;
              return (
                <button
                  key={monitor.id}
                  type="button"
                  className={`island-monitor-tile${monitor.hasIsland ? " has-island" : ""}${monitor.hasMain ? " has-main" : ""}`}
                  disabled={!canMove}
                  aria-pressed={monitor.hasIsland}
                  onClick={() => void moveToMonitor(monitor)}
                  title={
                    opened
                      ? monitor.hasIsland
                        ? `${monitor.label}（灵动岛当前所在屏幕）`
                        : `将灵动岛移至 ${monitor.label}`
                      : "开启灵动岛后可点击切换屏幕"
                  }
                >
                  <div className="island-monitor-screen">
                    {monitor.hasMain && (
                      <span className="island-monitor-window">主窗口</span>
                    )}
                    {monitor.hasIsland && (
                      <span
                        className={`island-monitor-pill dock-${islandDockPosition}${suppressed ? " is-suppressed" : ""}`}
                        style={{
                          left: `${Math.round((displayStatus?.islandX ?? 0.5) * 70 + 15)}%`,
                        }}
                      >
                        {suppressed ? "避让中" : "灵动岛"}
                      </span>
                    )}
                    {!monitor.hasIsland && opened && (
                      <span className="island-monitor-hover-hint">
                        {movingMonitor === monitor.id
                          ? "移动中…"
                          : "点击移至此处"}
                      </span>
                    )}
                  </div>
                  <div className="island-monitor-meta">
                    <span className="island-monitor-name">
                      <Monitor size={12} aria-hidden="true" />
                      {monitor.label}
                      {monitor.isPrimary && <em>主屏</em>}
                    </span>
                    <small>
                      {monitor.width} × {monitor.height}
                    </small>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <div className="island-bento-grid">
        <section
          className="island-card"
          aria-labelledby="island-appearance-title"
        >
          <div className="island-card-head">
            <h2 id="island-appearance-title">外观与材质</h2>
          </div>
          <div className="island-card-rows">
            <div className="island-option-row">
              <div className="island-option-label">
                <label id="island-width-label">展开宽度</label>
                <small>也可直接拖动展开后边缘调节</small>
              </div>
              <div className="island-padding-control">
                <Slider
                  aria-labelledby="island-width-label"
                  min={340}
                  max={800}
                  step={10}
                  value={[preferences.width]}
                  onValueChange={([width]) =>
                    change({ ...preferences, width })
                  }
                />
                <span>{preferences.width} px</span>
              </div>
            </div>
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-glass-switch">磨砂玻璃</label>
                <small>使用桌面半透明合成材质</small>
              </div>
              <Switch
                id="island-glass-switch"
                checked={preferences.glass}
                onCheckedChange={(glass) => change({ ...preferences, glass })}
              />
            </div>
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-shader-switch">动态背景</label>
                <small>随曲目色调缓慢流动的背景纹理</small>
              </div>
              <Switch
                id="island-shader-switch"
                checked={preferences.shader}
                onCheckedChange={(shader) => change({ ...preferences, shader })}
              />
            </div>
            {preferences.shader && (
              <div className="island-option-row">
                <div className="island-option-label">
                  <label id="island-shader-blur-label">背景模糊</label>
                </div>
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
              </div>
            )}
            {(preferences.shader || preferences.glass) && (
              <div className="island-option-row">
                <div className="island-option-label">
                  <label id="island-overlay-blur-label">叠层模糊</label>
                </div>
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
              </div>
            )}
          </div>
        </section>

        <section
          className="island-card"
          aria-labelledby="island-behavior-title"
        >
          <div className="island-card-head">
            <h2 id="island-behavior-title">提示与行为</h2>
          </div>
          <div className="island-card-rows">
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-event-hints-switch">
                  音量、输出设备与电源变化提示
                </label>
                <small>系统音量、播放设备或电源切换时短暂显示</small>
              </div>
              <Switch
                id="island-event-hints-switch"
                checked={preferences.eventHints}
                onCheckedChange={(eventHints) =>
                  change({ ...preferences, eventHints })
                }
              />
            </div>
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-fullscreen-switch">
                  同屏全屏应用时避让
                </label>
                <small>当前屏幕存在全屏应用时自动隐藏灵动岛</small>
              </div>
              <Switch
                id="island-fullscreen-switch"
                checked={preferences.avoidFullscreen}
                onCheckedChange={(avoidFullscreen) =>
                  change({ ...preferences, avoidFullscreen })
                }
              />
            </div>
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-lyrics-switch">收起时显示歌词</label>
                <small>播放音乐时在收起胶囊内同步滚动当前歌词</small>
              </div>
              <Switch
                id="island-lyrics-switch"
                checked={preferences.islandLyrics}
                onCheckedChange={(islandLyrics) =>
                  change({ ...preferences, islandLyrics })
                }
              />
            </div>
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-compact-media-switch">
                  暂停后保留音乐
                </label>
                <small>音乐暂停时仍在收起状态下保留曲目信息</small>
              </div>
              <Switch
                id="island-compact-media-switch"
                checked={preferences.compactMedia}
                onCheckedChange={(compactMedia) =>
                  change({ ...preferences, compactMedia, automatic: false })
                }
              />
            </div>
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-quota-labels-switch">
                  收起时额度显示文字标签
                </label>
                <small>在额度圆环旁一并展示工具名称</small>
              </div>
              <Switch
                id="island-quota-labels-switch"
                checked={preferences.compactQuotaLabels}
                onCheckedChange={(compactQuotaLabels) =>
                  change({ ...preferences, compactQuotaLabels })
                }
              />
            </div>
          </div>
        </section>
      </div>

      <section
        className="island-card island-widgets-card"
        aria-labelledby="island-widget-title"
      >
        <div className="island-card-head">
          <div>
            <h2 id="island-widget-title">收起时常驻组件</h2>
            <p className="island-card-desc">
              点击添加或直接拖入上方预览，支持调整排列顺序。
            </p>
          </div>
          <div className="island-segmented" aria-label="组件布局">
            <button
              type="button"
              aria-pressed={preferences.widgetLayout === "inline"}
              onClick={() => change({ ...preferences, widgetLayout: "inline" })}
            >
              横排
            </button>
            <button
              type="button"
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
          {palette.map(({ id, label, Icon }) => {
            const active = groupMembers(id).some((member) =>
              preferences.widgets.includes(member),
            );
            return (
              <button
                key={id}
                type="button"
                draggable
                onDragStart={(event) => dragWidget(event, id)}
                aria-pressed={active}
                title="拖入预览，或点击添加"
                onClick={() =>
                  change({
                    ...preferences,
                    widgets: active
                      ? preferences.widgets.filter(
                          (widget) => !groupMembers(id).includes(widget),
                        )
                      : [...preferences.widgets, ...groupMembers(id)],
                  })
                }
              >
                <Icon size={14} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {preferences.widgets.length > 0 && (
          <div className="island-widget-order-wrap">
            <span className="island-subsection-label">当前顺序</span>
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
                  <div className="island-widget-order-actions">
                    <button
                      type="button"
                      aria-label={`上移${groupLabel(id)}`}
                      disabled={index === 0}
                      onClick={() => moveWidget(index, -1)}
                    >
                      <ArrowLeft size={12} />
                    </button>
                    <button
                      type="button"
                      aria-label={`下移${groupLabel(id)}`}
                      disabled={index === groups.length - 1}
                      onClick={() => moveWidget(index, 1)}
                    >
                      <ArrowRight size={12} />
                    </button>
                    <button
                      type="button"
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
                      <X size={12} />
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="island-quota-divider" />

        <div className="island-card-head island-quota-head">
          <div>
            <h2 id="island-quota-pins-title">独立 Quota 组件</h2>
            <p className="island-card-desc">
              固定来源与窗口，显示已用比例和重置倒计时，暂无读数时保留为空。
            </p>
          </div>
          <button
            type="button"
            className="island-ghost-btn"
            onClick={() => onNavigate("metrics")}
          >
            设置数据源
            <ExternalLink size={12} aria-hidden="true" />
          </button>
        </div>

        <div className="island-quota-pins-grid">
          {quotaProviders.map((provider) => {
            const id: WidgetId = `quota:${provider}`;
            const windows = [
              ...new Map(
                providerWindows(snapshot?.quota, provider).map((w) => [w.id, w]),
              ).values(),
            ];
            const selected = preferences.quotaWindows[provider] ?? "";
            const enabled = preferences.widgets.includes(id);
            const options = [
              { value: AUTO_WINDOW, label: "自动选择最紧张窗口" },
              ...(selected && !windows.some((w) => w.id === selected)
                ? [{ value: selected, label: "已固定窗口（当前不可用）" }]
                : []),
              ...windows.map((window) => ({
                value: window.id,
                label: window.name,
              })),
            ];
            return (
              <div className="island-quota-pin-row" key={provider}>
                <button
                  type="button"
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
                  <span>{providerLabels[provider]}</span>
                  <small>{enabled ? "已固定" : "添加"}</small>
                </button>
                <Select
                  id={`island-quota-select-${provider}`}
                  label={`${providerLabels[provider]}额度窗口`}
                  value={selected || AUTO_WINDOW}
                  options={options}
                  onValueChange={(nextValue) =>
                    change({
                      ...preferences,
                      quotaWindows: {
                        ...preferences.quotaWindows,
                        [provider]: nextValue === AUTO_WINDOW ? "" : nextValue,
                      },
                    })
                  }
                />
              </div>
            );
          })}
        </div>
      </section>

      {(error || preferenceError) && (
        <p className="island-settings-error" role="alert">
          {error || preferenceError}
        </p>
      )}
    </main>
  );
}
