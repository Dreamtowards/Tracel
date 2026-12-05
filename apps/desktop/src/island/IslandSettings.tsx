import {
  quotaProviders,
  providerLabels,
  providerWindows,
} from "./quotaWidgets";
import { Fragment, useEffect, useRef, useState, type DragEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import Island from "./Island";
import {
  glassTextureOptions,
  ShaderCanvas,
  shaderPresetOptions,
} from "./IslandBackdrop";
import Spectrum from "./Spectrum";
import { Slider } from "../components/ui/Slider";
import { Select } from "../components/ui/Select";
import { Switch } from "@tracel/timeline/desktop/components/ui/Switch";
import {
  Battery,
  Cpu,
  ExternalLink,
  Gauge,
  GripVertical,
  HardDrive,
  LocateFixed,
  MemoryStick,
  Network,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import {
  defaultPreferences,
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

type LocateOutcome = {
  suppressed: boolean;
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
  const [locateNote, setLocateNote] = useState("");
  const [error, setError] = useState("");
  const [previewAttached, setPreviewAttached] = useState(false);
  const [previewDock, setPreviewDock] = useState<"top" | "bottom">("top");
  const [previewHeight, setPreviewHeight] = useState(220);
  const [draggingWidget, setDraggingWidget] = useState<WidgetId | null>(null);
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const orderListRef = useRef<HTMLOListElement>(null);
  const groups = groupedWidgets(preferences.widgets);
  const availablePalette = palette.filter(
    (item) =>
      !groupMembers(item.id).some((member) =>
        preferences.widgets.includes(member),
      ),
  );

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

  useEffect(() => {
    if (!draggingWidget) return;
    const reset = () => {
      setDraggingWidget(null);
      setDropSlot(null);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, [draggingWidget]);

  useEffect(() => {
    if (!locateNote) return;
    const timer = setTimeout(() => setLocateNote(""), 4000);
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
              width: Math.round(preferences.width * (preferences.scale / 100)),
            },
      );
      setOpened(!opened);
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
      setLocateNote(
        outcome.suppressed
          ? "当前因全屏应用避让已隐藏"
          : "已高亮闪烁提示灵动岛位置",
      );
    } catch (reason) {
      setError(`无法定位灵动岛：${String(reason)}`);
    } finally {
      setLocateBusy(false);
    }
  };

  const dragWidget = (event: DragEvent, id: WidgetId) => {
    event.dataTransfer.setData(widgetMime, id);
    event.dataTransfer.effectAllowed = "copyMove";
    setDraggingWidget(id);
  };

  const clearDragState = () => {
    setDraggingWidget(null);
    setDropSlot(null);
  };

  const resolveDropSlot = (clientX: number, clientY: number): number => {
    const items = Array.from(
      orderListRef.current?.querySelectorAll<HTMLLIElement>(
        "li[data-widget-item]",
      ) ?? [],
    );
    for (let i = 0; i < items.length; i++) {
      const rect = items[i].getBoundingClientRect();
      if (clientY < rect.top - 4) return i;
      if (clientY <= rect.bottom + 4 && clientX < rect.left + rect.width / 2) {
        return i;
      }
    }
    return items.length;
  };

  const dragIndex = draggingWidget
    ? groups.findIndex((g) => groupMembers(g.dragId).includes(draggingWidget))
    : -1;
  const showGhost =
    dropSlot !== null &&
    draggingWidget !== null &&
    (dragIndex < 0 ||
      (dropSlot !== dragIndex && dropSlot !== dragIndex + 1));

  return (
    <main className="island-settings">
      <header className="island-settings-head" data-tauri-drag-region>
        <div className="island-settings-title-row">
          <h1 data-tauri-drag-region>灵动岛</h1>
          <span className={`island-status-badge${opened ? " is-active" : ""}`}>
            <i aria-hidden="true" />
            {opened ? "运行中" : "未开启"}
          </span>
          {locateNote && (
            <span className="island-locate-note" role="status">
              {locateNote}
            </span>
          )}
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
            <div className="island-segmented" aria-label="预览停靠位置">
              <button
                type="button"
                aria-pressed={previewDock === "top"}
                onClick={() => setPreviewDock("top")}
              >
                顶部
              </button>
              <button
                type="button"
                aria-pressed={previewDock === "bottom"}
                onClick={() => setPreviewDock("bottom")}
              >
                底部
              </button>
            </div>
          </div>
        </div>
        <div
          className={`island-preview-scene${preferences.glass ? " has-glass-preview" : ""}`}
          style={{ height: Math.max(240, previewHeight + 64) }}
        >
          <div
            className={`island-preview-stage dock-${previewDock}${previewAttached ? " is-attached" : ""}`}
          >
            <Island
              attachment={previewAttached ? previewDock : null}
              preferences={{ ...preferences, dock: previewDock }}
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

      <section
        className="island-card island-widgets-card"
        aria-labelledby="island-widget-title"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes(widgetMime)) {
            event.preventDefault();
          }
        }}
      >
        <div className="island-card-head">
          <div>
            <h2 id="island-widget-title">收起时常驻组件</h2>
            <p className="island-card-desc">
              直接拖动已选组件调整顺序，点击下方组件即可添加或拖入上方预览。
            </p>
          </div>
        </div>

        {(groups.length > 0 || draggingWidget !== null) && (
          <ol
            ref={orderListRef}
            className={`island-widget-order${groups.length === 0 ? " is-empty-target" : ""}${draggingWidget ? " is-dragging-active" : ""}`}
            aria-label="组件顺序"
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(widgetMime)) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = dragIndex >= 0 ? "move" : "copy";
              const nextSlot = resolveDropSlot(event.clientX, event.clientY);
              if (dropSlot !== nextSlot) setDropSlot(nextSlot);
            }}
            onDragLeave={(event) => {
              if (
                !event.currentTarget.contains(event.relatedTarget as Node)
              ) {
                setDropSlot(null);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const dragged = parseWidgetId(
                event.dataTransfer.getData(widgetMime) || draggingWidget,
              );
              const slot =
                dropSlot ?? resolveDropSlot(event.clientX, event.clientY);
              clearDragState();
              if (!dragged) return;
              const base = [
                ...new Set([...preferences.widgets, ...groupMembers(dragged)]),
              ];
              const before = groups[slot]?.dragId;
              change({
                ...preferences,
                widgets: reorderWidgetGroup(base, dragged, before),
              });
            }}
          >
            {groups.map(({ dragId: id }, index) => {
              const isDragged =
                draggingWidget !== null &&
                groupMembers(id).includes(draggingWidget);
              return (
                <Fragment key={id}>
                  {showGhost && dropSlot === index && (
                    <li className="island-widget-ghost" aria-hidden="true">
                      <GripVertical size={13} />
                      <span>{groupLabel(draggingWidget!)}</span>
                    </li>
                  )}
                  <li
                    data-widget-item={id}
                    draggable
                    className={isDragged ? "is-dragging" : undefined}
                    onDragStart={(event) => dragWidget(event, id)}
                    onDragEnd={clearDragState}
                  >
                    <GripVertical size={13} aria-hidden="true" />
                    <span>{groupLabel(id)}</span>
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
                  </li>
                </Fragment>
              );
            })}
            {showGhost && dropSlot === groups.length && (
              <li className="island-widget-ghost" aria-hidden="true">
                <GripVertical size={13} />
                <span>{groupLabel(draggingWidget!)}</span>
              </li>
            )}
            {groups.length === 0 && !showGhost && (
              <li className="island-widget-empty-hint" aria-hidden="true">
                拖放到此处添加并排序
              </li>
            )}
          </ol>
        )}

        {availablePalette.length > 0 && (
          <div className="island-widget-palette" aria-label="可添加组件">
            {availablePalette.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                draggable
                onDragStart={(event) => dragWidget(event, id)}
                onDragEnd={clearDragState}
                title="点击添加，或拖入预览"
                onClick={() =>
                  change({
                    ...preferences,
                    widgets: [...preferences.widgets, ...groupMembers(id)],
                  })
                }
              >
                <Plus size={12} aria-hidden="true" />
                <Icon size={13} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}

        <div className="island-widget-options">
          <div className="island-option-row">
            <div className="island-option-label">
              <label htmlFor="island-widget-verbose-switch">
                显示详细参数
              </label>
              <small>
                开启后显示频率/容量，并将网络上下行、磁盘读写分开展示；关闭则合并速率之和
              </small>
            </div>
            <Switch
              id="island-widget-verbose-switch"
              checked={preferences.verboseWidgets}
              onCheckedChange={(verboseWidgets) =>
                change({ ...preferences, verboseWidgets })
              }
            />
          </div>
        </div>
      </section>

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
                <span>外观主题</span>
                <small>切换深色与浅色胶囊外观</small>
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
                <label id="island-scale-label">整体缩放</label>
                <small>等比例缩放文字、图标、组件与间距</small>
              </div>
              <div className="island-padding-control">
                <Slider
                  aria-labelledby="island-scale-label"
                  min={75}
                  max={150}
                  step={5}
                  value={[preferences.scale]}
                  onValueChange={([scale]) =>
                    change({ ...preferences, scale })
                  }
                />
                <span>{preferences.scale}%</span>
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
            {preferences.glass && (
              <div className="island-glass-controls">
                <div className="island-option-row">
                  <div className="island-option-label">
                    <label id="island-glass-transparency-label">玻璃透明度</label>
                    <small>数值越高越通透，越低越厚重</small>
                  </div>
                  <div className="island-padding-control">
                    <Slider
                      aria-labelledby="island-glass-transparency-label"
                      min={15}
                      max={90}
                      step={5}
                      value={[preferences.glassTransparency]}
                      onValueChange={([glassTransparency]) =>
                        change({ ...preferences, glassTransparency })
                      }
                    />
                    <span>{preferences.glassTransparency}%</span>
                  </div>
                </div>
                <div className="island-glass-texture-row">
                  <div className="island-option-label">
                    <span>玻璃质感</span>
                    <small>切换边缘高光、雾面噪点与通透折射风格</small>
                  </div>
                  <div
                    className="island-glass-picker"
                    role="radiogroup"
                    aria-label="玻璃质感"
                  >
                    {glassTextureOptions.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={preferences.glassTexture === option.id}
                        onClick={() =>
                          change({ ...preferences, glassTexture: option.id })
                        }
                      >
                        <strong>{option.name}</strong>
                        <small>{option.description}</small>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="island-option-row">
                  <div className="island-option-label">
                    <label id="island-glass-sheen-label">镜面高光</label>
                    <small>调节胶囊表面的玻璃反光与边缘折射</small>
                  </div>
                  <div className="island-padding-control">
                    <Slider
                      aria-labelledby="island-glass-sheen-label"
                      min={0}
                      max={100}
                      step={10}
                      value={[preferences.glassSheen]}
                      onValueChange={([glassSheen]) =>
                        change({ ...preferences, glassSheen })
                      }
                    />
                    <span>{preferences.glassSheen}%</span>
                  </div>
                </div>
              </div>
            )}
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-shader-switch">动态背景</label>
                <small>在胶囊底层渲染柔和动态着色器纹理</small>
              </div>
              <Switch
                id="island-shader-switch"
                checked={preferences.shader}
                onCheckedChange={(shader) => change({ ...preferences, shader })}
              />
            </div>
            {preferences.shader && (
              <div className="island-shader-picker-row">
                <div className="island-option-label">
                  <span>动态背景风格</span>
                  <small>实时预览并切换不同的动态着色器效果</small>
                </div>
                <div
                  className="island-shader-picker"
                  role="radiogroup"
                  aria-label="动态背景风格"
                >
                  {shaderPresetOptions.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={preferences.shaderStyle === option.id}
                      onClick={() =>
                        change({ ...preferences, shaderStyle: option.id })
                      }
                    >
                      <span
                        className="island-shader-swatch"
                        style={{ background: option.fallback }}
                      >
                        <ShaderCanvas
                          light={preferences.theme === "cream"}
                          styleId={option.id}
                          thumbnail
                          className="island-shader-thumb-canvas"
                        />
                      </span>
                      <span className="island-shader-meta">
                        <strong>{option.name}</strong>
                        <small>{option.description}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-border-switch">灵动岛边框</label>
                <small>关闭后彻底隐藏胶囊边缘描边</small>
              </div>
              <Switch
                id="island-border-switch"
                checked={preferences.showBorder}
                onCheckedChange={(showBorder) =>
                  change({ ...preferences, showBorder })
                }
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
            <div className="island-option-row">
              <div className="island-option-label">
                <label htmlFor="island-widget-nav-switch">
                  点击收起组件直达详情
                </label>
                <small>点击 CPU、GPU、内存、网络、磁盘、额度或专注微件直接展开对应页面</small>
              </div>
              <Switch
                id="island-widget-nav-switch"
                checked={preferences.widgetClickNavigation}
                onCheckedChange={(widgetClickNavigation) =>
                  change({ ...preferences, widgetClickNavigation })
                }
              />
            </div>
          </div>
        </section>
      </div>

      <section
        className="island-card island-quota-card"
        aria-labelledby="island-quota-pins-title"
      >
        <div className="island-card-head">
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

      <section
        className="island-card island-spectrum-card"
        aria-labelledby="island-spectrum-title"
      >
        <div className="island-card-head">
          <div>
            <div className="island-spectrum-title-group">
              <h2 id="island-spectrum-title">实时频谱</h2>
              <Spectrum
                active={islandNative}
                gain={preferences.spectrumGain}
                smoothing={preferences.spectrumSmoothing}
                contrast={preferences.spectrumContrast}
              />
            </div>
            <p className="island-card-desc">
              调节音乐播放时频谱柱的跳动幅度、平滑度与节奏反差，改动会实时同步到灵动岛。
            </p>
          </div>
          <button
            type="button"
            className="island-ghost-btn"
            disabled={
              preferences.spectrumGain === defaultPreferences.spectrumGain &&
              preferences.spectrumSmoothing ===
                defaultPreferences.spectrumSmoothing &&
              preferences.spectrumContrast ===
                defaultPreferences.spectrumContrast
            }
            onClick={() =>
              change({
                ...preferences,
                spectrumGain: defaultPreferences.spectrumGain,
                spectrumSmoothing: defaultPreferences.spectrumSmoothing,
                spectrumContrast: defaultPreferences.spectrumContrast,
              })
            }
          >
            <RotateCcw size={12} aria-hidden="true" />
            恢复默认
          </button>
        </div>

        <div className="island-card-rows">
          <div className="island-option-row">
            <div className="island-option-label">
              <label id="island-spectrum-gain-label">跳动幅度</label>
              <small>整体响应灵敏度，越大在轻音下也能跳得更明显</small>
            </div>
            <div className="island-padding-control">
              <Slider
                aria-labelledby="island-spectrum-gain-label"
                min={50}
                max={200}
                step={5}
                value={[preferences.spectrumGain]}
                onValueChange={([spectrumGain]) =>
                  change({ ...preferences, spectrumGain })
                }
              />
              <span>{preferences.spectrumGain}%</span>
            </div>
          </div>
          <div className="island-option-row">
            <div className="island-option-label">
              <label id="island-spectrum-smoothing-label">平滑阻尼</label>
              <small>越小对鼓点越灵敏，越大起伏越柔顺舒缓</small>
            </div>
            <div className="island-padding-control">
              <Slider
                aria-labelledby="island-spectrum-smoothing-label"
                min={0}
                max={85}
                step={5}
                value={[preferences.spectrumSmoothing]}
                onValueChange={([spectrumSmoothing]) =>
                  change({ ...preferences, spectrumSmoothing })
                }
              />
              <span>{preferences.spectrumSmoothing}%</span>
            </div>
          </div>
          <div className="island-option-row">
            <div className="island-option-label">
              <label id="island-spectrum-contrast-label">节奏反差</label>
              <small>增大后强弱拍落差更鲜明，减小则各频段更饱满</small>
            </div>
            <div className="island-padding-control">
              <Slider
                aria-labelledby="island-spectrum-contrast-label"
                min={0.6}
                max={2}
                step={0.1}
                value={[preferences.spectrumContrast]}
                onValueChange={([spectrumContrast]) =>
                  change({
                    ...preferences,
                    spectrumContrast: Math.round(spectrumContrast * 10) / 10,
                  })
                }
              />
              <span>{preferences.spectrumContrast.toFixed(1)}</span>
            </div>
          </div>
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
