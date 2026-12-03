import {
  applyPreset,
  layoutPresets,
  matchesPreset,
  restoreLayout,
} from "./presets";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  Check,
  CirclePause,
  LocateFixed,
  RotateCcw,
  X,
  Timer,
} from "lucide-react";
import {
  compactIslandWidth,
  focusDurations,
  focusRemaining,
  glassTintAlpha,
  timerLabel,
  type FocusDurationMinutes,
  type IslandPage,
  type IslandPreferences,
  type IslandSnapshot,
  islandSize,
  type ResizeEdge,
  type WidgetId,
  parseWidgetId,
  widgetMime,
  groupedWidgets,
  groupMembers,
  reorderWidgetGroup,
} from "./model";
import ActivityCenter, { useActivityQueue } from "./ActivityCenter";
import { activityCandidates } from "./activityQueue";
import { useMedia } from "./useMedia";
import { useArtwork } from "./useArtwork";
import { useLyrics } from "./useLyrics";
import { useShelf } from "./useShelf";
import { usePerformance } from "./usePerformance";
import { islandNative } from "./useIsland";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { currentLyric, hasEffectiveLyrics } from "./lyrics";
import { mediaPosition } from "./mediaModel";
import CompactActivity from "./CompactActivity";
import { automaticScene, compactMediaVisible, scenePage } from "./automatic";
import TransientEvent, { useTransientEvent } from "./TransientEvent";
import PerformancePage from "./PerformancePage";
import type { PerformanceView } from "./performanceModel";
import MediaPage from "./MediaPage";
import QuotaRingPage from "./QuotaRings";
import ShelfPage, { type ShelfSubTab } from "./ShelfPage";
import IslandBackdrop from "./IslandBackdrop";
import SolidIcon from "./SolidIcon";
import Spectrum from "./Spectrum";
import {
  CompactFocusPill,
  WidgetStrip,
  type WidgetNavigateTarget,
} from "./Widgets";
import {
  notchBorderPath,
  notchOutline,
  type Attachment,
} from "./shape";

type Tab = IslandPage;
type Props = {
  preferences: IslandPreferences;
  snapshot: IslandSnapshot | null;
  error?: string;
  preview?: boolean;
  frameRef?: RefObject<HTMLElement | null>;
  attachment?: Attachment | null;
  dragging?: boolean;
  locateSignal?: number;
  onWidgetsChange?: (widgets: WidgetId[]) => void;
  onPreferencesChange?: (preferences: IslandPreferences) => void;
  onOpenMain: (page: "timeline" | "quota" | "metrics" | "island") => void;
  onClose?: () => void;
  onDrag?: () => void;
  onResize?: (
    size: { width: number; height: number },
    edge: ResizeEdge,
  ) => Promise<void>;
  onSizeChange?: (size: { width: number; height: number }) => void;
};

function useFocus(preview: boolean, configuredMinutes: FocusDurationMinutes) {
  const key = `tracel.island.focus.${preview ? "preview" : "desktop"}.v1`;
  const [deadline, setDeadline] = useState<number | null>(() => {
    try {
      const value = Number(localStorage.getItem(key));
      return Number.isFinite(value) &&
        value > Date.now() &&
        value <= Date.now() + 60 * 60_000
        ? value
        : null;
    } catch {
      return null;
    }
  });
  const [paused, setPaused] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);
  const [now, setNow] = useState(Date.now);
  const totalSeconds = configuredMinutes * 60;
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, deadline ? 1000 : 15_000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [deadline]);
  useEffect(() => {
    try {
      deadline
        ? localStorage.setItem(key, String(deadline))
        : localStorage.removeItem(key);
    } catch {
      /* Timer still works for this session. */
    }
  }, [deadline, key]);
  useEffect(() => {
    if (deadline !== null && now >= deadline) {
      setDeadline(null);
      setFinished(true);
    }
  }, [deadline, now]);
  const remaining =
    deadline !== null
      ? focusRemaining(deadline, now)
      : (paused ?? (finished ? 0 : totalSeconds));
  return {
    now,
    remaining,
    totalSeconds,
    running: deadline !== null,
    finished,
    start: () => {
      setFinished(false);
      setDeadline(Date.now() + (paused ?? totalSeconds) * 1000);
      setPaused(null);
      setNow(Date.now());
    },
    pause: () => {
      setPaused(focusRemaining(deadline, Date.now()));
      setDeadline(null);
    },
    reset: () => {
      setDeadline(null);
      setPaused(null);
      setFinished(false);
    },
    selectDuration: () => {
      setDeadline(null);
      setPaused(null);
      setFinished(false);
    },
  };
}

export default function Island({
  preferences,
  snapshot,
  error,
  preview = false,
  frameRef,
  attachment,
  dragging = false,
  locateSignal = 0,
  onWidgetsChange,
  onPreferencesChange,
  onOpenMain,
  onClose,
  onDrag,
  onResize,
  onSizeChange,
}: Props) {
  const media = useMedia(true);
  const artwork = useArtwork(media.snapshot?.track?.artwork);
  const lyrics = useLyrics(media.snapshot?.track);
  const shelf = useShelf(preview);
  const [shelfTab, setShelfTab] = useState<ShelfSubTab>("files");
  const [fileDragOver, setFileDragOver] = useState(false);
  const [rangeDragging, setRangeDragging] = useState(false);
  useEffect(() => {
    const release = () => setRangeDragging(false);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
    };
  }, []);

  const [hover, setHover] = useState(false);
  const localFrame = useRef<HTMLElement | null>(null);
  const borderSvgRef = useRef<SVGSVGElement | null>(null);
  const borderPathRef = useRef<SVGPathElement | null>(null);
  const syncAttachmentShape = useRef<
    (node: HTMLElement, width: number, height: number) => void
  >(() => {});
  syncAttachmentShape.current = (node, width, height) => {
    if (!attachment || width <= 0 || height <= 0) {
      node.style.clipPath = "";
      return;
    }
    const points = notchOutline(width, height, attachment);
    node.style.clipPath = `polygon(${points
      .map(([x, y]) => `${x}px ${y}px`)
      .join(",")})`;
    if (borderSvgRef.current) {
      borderSvgRef.current.setAttribute("viewBox", `0 0 ${width} ${height}`);
    }
    if (borderPathRef.current) {
      borderPathRef.current.setAttribute(
        "d",
        notchBorderPath(width, height, attachment),
      );
    }
  };
  useEffect(() => {
    const node = localFrame.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const box = entry.borderBoxSize[0];
      if (box) {
        syncAttachmentShape.current(node, box.inlineSize, box.blockSize);
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const [pinned, setPinned] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tab, setTab] = useState<Tab>(preferences.startPage);
  const [perfView, setPerfView] = useState<PerformanceView>("overview");
  useEffect(() => setTab(preferences.startPage), [preferences.startPage]);
  const [localFocusMinutes, setLocalFocusMinutes] =
    useState<FocusDurationMinutes>(preferences.focusMinutes);
  useEffect(
    () => setLocalFocusMinutes(preferences.focusMinutes),
    [preferences.focusMinutes],
  );
  const [activityExpanded, setActivityExpanded] = useState(false);
  const [microphoneOpen, setMicrophoneOpen] = useState(false);
  const microphoneApps = snapshot?.microphone?.available
    ? snapshot.microphone.apps
    : [];
  useEffect(() => setMicrophoneOpen(false), [tab]);
  useEffect(() => {
    if (!microphoneApps.length) setMicrophoneOpen(false);
  }, [microphoneApps.length]);
  useEffect(() => {
    if (!microphoneOpen) return;
    const dismiss = (event: MouseEvent) => {
      if (
        !(event.target as Element).closest(
          ".island-mic-indicator,.island-microphone-details",
        )
      )
        setMicrophoneOpen(false);
    };
    document.addEventListener("click", dismiss);
    return () => document.removeEventListener("click", dismiss);
  }, [microphoneOpen]);
  const [size, setSize] = useState(() => ({
    width: preferences.width,
    height: 220,
  }));
  const sizeRef = useRef(size);
  const [compactNow, setCompactNow] = useState(Date.now);
  const [resizing, setResizing] = useState(false);
  const [resizeError, setResizeError] = useState("");
  const gesture = useRef<{
    edge: ResizeEdge;
    x: number;
    y: number;
    width: number;
    height: number;
    scale: number;
  } | null>(null);
  const resizePending = useRef(false);
  const resizeQueued = useRef<{ size: typeof size; edge: ResizeEdge } | null>(
    null,
  );
  useEffect(() => {
    if (!gesture.current) {
      const next = { ...sizeRef.current, width: preferences.width };
      sizeRef.current = next;
      setSize(next);
    }
  }, [preferences.width]);
  const islandScale = preferences.scale / 100;
  const islandScaleRef = useRef(islandScale);
  islandScaleRef.current = islandScale;
  const applySize = (next: typeof size, edge: ResizeEdge) => {
    sizeRef.current = next;
    setSize(next);
    if (!onResize) return;
    const scale = islandScaleRef.current;
    resizeQueued.current = {
      size: {
        width: Math.round(next.width * scale),
        height: Math.max(48, Math.ceil(next.height * scale)),
      },
      edge,
    };
    const flush = async () => {
      if (resizePending.current || !resizeQueued.current) return;
      const request = resizeQueued.current;
      resizeQueued.current = null;
      resizePending.current = true;
      try {
        await onResize(request.size, request.edge);
        setResizeError("");
      } catch {
        setResizeError("无法调整窗口大小");
      } finally {
        resizePending.current = false;
        if (resizeQueued.current) void flush();
      }
    };
    void flush();
  };
  useEffect(() => {
    if (!onResize) return;
    applyRef.current(sizeRef.current, "se");
  }, [islandScale]);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const lastPointer = useRef({ x: 0, y: 0 });
  const collapseGuard = useRef({ active: false, x: 0, y: 0 });
  const expanded =
    hover ||
    pinned ||
    keyboard ||
    menuOpen ||
    resizing ||
    dragging ||
    rangeDragging ||
    microphoneOpen ||
    fileDragOver;
  useEffect(() => {
    const clearGuardOnExit = () => {
      collapseGuard.current.active = false;
    };
    document.addEventListener("mouseleave", clearGuardOnExit);
    return () => document.removeEventListener("mouseleave", clearGuardOnExit);
  }, []);
  useEffect(() => {
    if (!hover) return;
    const scheduleClose = () => {
      if (closeTimer.current) return;
      closeTimer.current = setTimeout(() => {
        closeTimer.current = undefined;
        collapseGuard.current = {
          active: true,
          x: lastPointer.current.x,
          y: lastPointer.current.y,
        };
        setHover(false);
      }, 380);
    };
    const onDocPointerMove = (event: PointerEvent) => {
      lastPointer.current = { x: event.clientX, y: event.clientY };
      const el = localFrame.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const near =
        event.clientX >= rect.left - 4 &&
        event.clientX <= rect.right + 4 &&
        event.clientY >= rect.top - 4 &&
        event.clientY <= rect.bottom + 4;
      if (near) {
        if (closeTimer.current) {
          clearTimeout(closeTimer.current);
          closeTimer.current = undefined;
        }
      } else {
        scheduleClose();
      }
    };
    const onDocLeave = () => scheduleClose();
    document.addEventListener("pointermove", onDocPointerMove);
    document.addEventListener("mouseleave", onDocLeave);
    return () => {
      document.removeEventListener("pointermove", onDocPointerMove);
      document.removeEventListener("mouseleave", onDocLeave);
    };
  }, [hover]);
  const perf = usePerformance(expanded && tab === "overview", snapshot);
  const automatic = preferences.automatic && !pinned;
  const scene = automaticScene(media.stale ? null : media.snapshot, snapshot);
  const compactMusic = compactMediaVisible(media.snapshot, preferences);
  useEffect(() => {
    if (
      expanded ||
      !compactMusic ||
      !preferences.islandLyrics ||
      media.stale ||
      !media.snapshot?.track?.playing ||
      !lyrics.synced
    )
      return;
    setCompactNow(Date.now());
    const timer = setInterval(() => setCompactNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [
    expanded,
    compactMusic,
    preferences.islandLyrics,
    media.stale,
    media.snapshot?.track?.playing,
    lyrics.synced,
  ]);
  const compactPosition = mediaPosition(
    media.snapshot,
    media.stale
      ? (media.snapshot?.capturedAtMs ?? compactNow)
      : Math.max(compactNow, media.snapshot?.capturedAtMs ?? 0),
  );
  const compactLyric =
    lyrics.synced &&
    media.snapshot?.track &&
    hasEffectiveLyrics(lyrics.lines, lyrics.plain)
      ? currentLyric(lyrics.lines, compactPosition, lyrics.offset)
      : null;
  const activeCompactLyric =
    compactLyric && compactLyric.line.text.trim()
      ? { index: compactLyric.index, text: compactLyric.line.text }
      : null;
  const transient = useTransientEvent(
    media.stale ? null : media.snapshot,
    snapshot,
    preferences.eventHints,
  );
  const [locating, setLocating] = useState(false);
  useEffect(() => {
    if (!locateSignal) return;
    setLocating(true);
    const timer = setTimeout(() => setLocating(false), 2800);
    return () => clearTimeout(timer);
  }, [locateSignal]);
  useEffect(() => {
    if (automatic && !expanded) setTab(scenePage(scene, preferences.startPage));
  }, [automatic, expanded, scene, preferences.startPage]);
  const contentRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [compactHeight, setCompactHeight] = useState(40);
  const [measuredCompactWidth, setMeasuredCompactWidth] = useState<number | null>(
    null,
  );
  const [dropActive, setDropActive] = useState(false);
  const applyRef = useRef(applySize);
  applyRef.current = applySize;
  const focus = useFocus(preview, localFocusMinutes);
  const compactFocusVisible = focus.running && !transient.event && !locating;
  const widgetClickEnabled = preferences.widgetClickNavigation && !preview;
  const openFromCompactWidget = (
    target: WidgetNavigateTarget | { tab: "focus" },
  ) => {
    if (openTimer.current) {
      clearTimeout(openTimer.current);
      openTimer.current = undefined;
    }
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = undefined;
    }
    collapseGuard.current.active = false;
    if (target.tab === "overview") {
      setPerfView(target.perfView);
      setTab("overview");
    } else {
      setTab(target.tab);
    }
    setHover(true);
  };
  const queue = useActivityQueue(
    activityCandidates(snapshot, focus.finished, Date.now()).filter(
      (entry) => !entry.id.startsWith("microphone:"),
    ),
  );
  const compactGroups = groupedWidgets(preferences.widgets);
  const hasCompactLyrics = Boolean(
    preferences.islandLyrics &&
      activeCompactLyric &&
      !media.stale &&
      media.snapshot?.track?.playing,
  );
  const estimatedWidgetsWidth = compactGroups.reduce((sum, group, index) => {
    const gap = index > 0 ? 8 : 0;
    if (group.id.startsWith("quota:")) {
      return sum + gap + (preferences.compactQuotaLabels ? 78 : 28);
    }
    if (group.id === "quota" && !preferences.compactQuotaLabels) {
      return sum + gap + 28;
    }
    if (group.id === "battery") {
      return sum + gap + 24;
    }
    if (group.id === "network" || group.id === "disk") {
      return sum + gap + (preferences.verboseWidgets ? 66 : 58);
    }
    if (group.id === "cpu" || group.id === "gpu" || group.id === "memory") {
      return sum + gap + (preferences.verboseWidgets ? 58 : 48);
    }
    return sum + gap + 50;
  }, 0);
  const fallbackCompactWidth = compactIslandWidth({
    transient: !!transient.event || locating,
    attached: !!attachment,
    compactMusic,
    hasLyrics: hasCompactLyrics,
    stackedWidgets: false,
    hasWidgets: compactGroups.length > 0,
    clockWidth: 42,
    widgetsWidth: estimatedWidgetsWidth,
    musicContentWidth: hasCompactLyrics ? 268 : 220,
    micVisible: microphoneApps.length > 0,
    badgeVisible: false,
    focusVisible: compactFocusVisible,
  });
  const compactWidth = measuredCompactWidth ?? fallbackCompactWidth;
  useLayoutEffect(() => {
    const node = localFrame.current;
    if (!node) return;
    syncAttachmentShape.current(node, node.offsetWidth, node.offsetHeight);
  }, [
    attachment,
    expanded,
    size.width,
    size.height,
    compactWidth,
    compactHeight,
    preferences.showBorder,
    islandScale,
  ]);
  useEffect(() => {
    const content = contentRef.current,
      header = headerRef.current;
    if (!content || !header) return;
    const textWidthOf = (el: HTMLElement | null) => {
      if (!el || !el.textContent) return 0;
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        const frame = localFrame.current;
        const zoomFactor =
          frame && frame.offsetWidth > 0
            ? frame.getBoundingClientRect().width / frame.offsetWidth
            : 1;
        return Math.ceil(range.getBoundingClientRect().width / zoomFactor);
      } catch {
        return el.scrollWidth;
      }
    };
    const measure = () => {
      let nextCompact = fallbackCompactWidth;
      if (!expanded) {
        const clockTimeEl = header.querySelector<HTMLElement>(
          ".island-clockline time",
        );
        const widgetsEl = header.querySelector<HTMLElement>(".island-widgets");
        const metaTitle = header.querySelector<HTMLElement>(
          ".island-live-meta strong",
        );
        const metaArtist = header.querySelector<HTMLElement>(
          ".island-live-meta span",
        );
        const metaWidth = metaTitle
          ? textWidthOf(metaTitle) +
            (metaArtist ? 6 + textWidthOf(metaArtist) : 0)
          : 180;
        nextCompact = compactIslandWidth({
          transient: !!transient.event || locating,
          attached: !!attachment,
          compactMusic,
          hasLyrics: hasCompactLyrics,
          stackedWidgets: false,
          hasWidgets: compactGroups.length > 0,
          clockWidth: textWidthOf(clockTimeEl) || 42,
          widgetsWidth: widgetsEl?.offsetWidth || estimatedWidgetsWidth,
          musicContentWidth: hasCompactLyrics ? 268 : 64 + metaWidth,
          micVisible: microphoneApps.length > 0,
          badgeVisible: false,
          focusVisible: compactFocusVisible,
        });
        setMeasuredCompactWidth((prev) =>
          prev === nextCompact ? prev : nextCompact,
        );
      }
      const height = Math.ceil(header.offsetHeight + content.offsetHeight);
      const nativeHeight = Math.max(64, height);
      const targetWidth = gesture.current
        ? sizeRef.current.width
        : preferences.width;
      const nativeWidth = expanded
        ? targetWidth
        : Math.min(800, Math.max(targetWidth, nextCompact));
      if (
        nativeHeight !== sizeRef.current.height ||
        nativeWidth !== sizeRef.current.width
      ) {
        applyRef.current(
          { width: nativeWidth, height: nativeHeight },
          gesture.current?.edge ?? "se",
        );
      }
      if (!expanded) {
        setCompactHeight(Math.max(40, Math.ceil(header.offsetHeight)));
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    observer.observe(header);
    const widgetsEl = header.querySelector<HTMLElement>(".island-widgets");
    if (widgetsEl) observer.observe(widgetsEl);
    measure();
    return () => observer.disconnect();
  }, [
    expanded,
    preferences.width,
    preferences.widgets,
    preferences.widgetLayout,
    preferences.compactQuotaLabels,
    preferences.verboseWidgets,
    islandScale,
    compactMusic,
    hasCompactLyrics,
    media.snapshot?.track?.key,
    media.snapshot?.track?.title,
    media.snapshot?.track?.artist,
    media.stale,
    transient.event,
    locating,
    attachment,
    microphoneApps.length,
    queue.entries.length,
    focus.running,
    tab,
    fallbackCompactWidth,
    estimatedWidgetsWidth,
  ]);
  const time = new Date(focus.now);
  const clock = time.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const date = time.toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
  });
  const weekday = time.toLocaleDateString("zh-CN", { weekday: "short" });
  useEffect(() => {
    return () => {
      clearTimeout(closeTimer.current);
      clearTimeout(openTimer.current);
    };
  }, []);
  useEffect(() => {
    const dismiss = () => {
      if (openTimer.current) {
        clearTimeout(openTimer.current);
        openTimer.current = undefined;
      }
      setMicrophoneOpen(false);
      setMenuOpen(false);
      setKeyboard(false);
      setHover(false);
      setFileDragOver(false);
    };
    window.addEventListener("blur", dismiss);
    return () => window.removeEventListener("blur", dismiss);
  }, []);
  useEffect(() => {
    if (!islandNative || preview) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    void getCurrentWindow()
      .onDragDropEvent((event) => {
        if (!active) return;
        const payload = event.payload;
        if (payload.type === "enter") {
          setFileDragOver(true);
          setShelfTab("files");
          setTab("shelf");
        } else if (payload.type === "drop") {
          setFileDragOver(false);
          setShelfTab("files");
          setTab("shelf");
          if (payload.paths.length) {
            void shelf.addPaths(payload.paths);
          }
        } else if (payload.type === "leave") {
          setFileDragOver(false);
        }
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, [preview, shelf.addPaths]);

  const content =
    tab === "media" ? null : tab === "shelf" ? (
      <ShelfPage
        shelf={shelf}
        subTab={shelfTab}
        onSubTabChange={setShelfTab}
        dragOver={fileDragOver}
      />
    ) : tab === "overview" ? (
      <PerformancePage
        perf={perf}
        snapshot={snapshot}
        error={error}
        view={perfView}
        onViewChange={setPerfView}
        onQuota={() => setTab("quota")}
        onSources={() => onOpenMain("metrics")}
      />
    ) : tab === "quota" ? (
      <QuotaRingPage
        status={snapshot?.quota}
        now={Date.now()}
        preview={preview}
        onOpenMain={onOpenMain}
      />
    ) : (
      <div className="island-focus" key="focus">
        <strong className="island-countdown">
          {timerLabel(focus.remaining)}
        </strong>
        {focus.finished && (
          <span className="island-focus-caption" role="status">
            已完成
          </span>
        )}
        <div
          className="island-focus-durations"
          role="group"
          aria-label="专注时长"
        >
          {focusDurations.map((minutes) => (
            <button
              key={minutes}
              type="button"
              className="island-focus-duration"
              aria-pressed={localFocusMinutes === minutes}
              onClick={() => {
                setLocalFocusMinutes(minutes);
                focus.selectDuration();
                onPreferencesChange?.({
                  ...preferences,
                  focusMinutes: minutes,
                });
              }}
            >
              {minutes} 分钟
            </button>
          ))}
        </div>
        <div className="island-focus-actions">
          <button
            className="island-primary"
            onClick={focus.running ? focus.pause : focus.start}
          >
            {focus.running ? (
              <CirclePause size={15} />
            ) : focus.finished ? (
              <Check size={15} />
            ) : (
              <Timer size={15} />
            )}
            {focus.running ? "暂停" : focus.finished ? "重新开始" : "开始"}
          </button>
          <button
            className="island-icon"
            title="重置"
            aria-label="重置计时"
            onClick={focus.reset}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </div>
    );

  return (
    <section
      ref={(node) => {
        localFrame.current = node;
        if (frameRef) frameRef.current = node;
      }}
      className={`tracel-island ${preferences.theme}${expanded ? " is-expanded" : ""}${resizing ? " is-resizing" : ""}${locating ? " is-locating" : ""}`}
      data-attachment={attachment ?? undefined}
      data-glass={preferences.glass || undefined}
      data-glass-texture={preferences.glass ? preferences.glassTexture : undefined}
      data-no-border={!preferences.showBorder || undefined}
      data-live-media={compactMusic || undefined}
      data-shader={preferences.shader || undefined}
      data-drop-active={dropActive || undefined}
      data-has-widgets={preferences.widgets.length > 0 || undefined}
      data-focus-running={compactFocusVisible || undefined}
      data-event={!!transient.event || locating || undefined}
      data-locating={locating || undefined}
      data-music-page={tab === "media" || undefined}
      data-widget-layout={preferences.widgetLayout}
      style={
        {
          "--island-scale": String(islandScale),
          "--island-width": `${size.width}px`,
          "--island-height": `${size.height}px`,
          "--island-compact-height": `${compactHeight}px`,
          "--island-compact-width": `${compactWidth}px`,
          "--glass-alpha": String(
            glassTintAlpha(preferences.theme, preferences.glassTransparency),
          ),
          "--glass-sheen": String(preferences.glassSheen / 100),
          ...(artwork.accent ? { "--art-accent": artwork.accent } : {}),
          ...(attachment ? { borderRadius: 0 } : {}),
        } as CSSProperties
      }
      aria-label="Tracel 灵动岛"
      onPointerDownCapture={(event) => {
        if ((event.target as HTMLElement).matches('input[type="range"]'))
          setRangeDragging(true);
        if (
          widgetClickEnabled &&
          openTimer.current &&
          (event.target as Element).closest(
            ".island-widget.is-clickable,.island-compact-focus.is-clickable",
          )
        ) {
          clearTimeout(openTimer.current);
          openTimer.current = undefined;
        }
      }}
      onDragOver={(event) => {
        if (onWidgetsChange && event.dataTransfer.types.includes(widgetMime)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDropActive(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node))
          setDropActive(false);
      }}
      onDrop={(event) => {
        const widget = parseWidgetId(event.dataTransfer.getData(widgetMime));
        if (!widget || !onWidgetsChange) return;
        event.preventDefault();
        setDropActive(false);
        const base = [
          ...new Set([...preferences.widgets, ...groupMembers(widget)]),
        ];
        let target = parseWidgetId(
          (event.target as HTMLElement).closest<HTMLElement>("[data-widget]")
            ?.dataset.widget,
        );
        if (!target) {
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              ".island-widgets [data-widget]",
            ),
          );
          const hit = items.find((el) => {
            const rect = el.getBoundingClientRect();
            return event.clientX < rect.left + rect.width / 2;
          });
          target = parseWidgetId(hit?.dataset.widget);
        }
        onWidgetsChange(reorderWidgetGroup(base, widget, target ?? undefined));
      }}
      onDragStart={(event) => {
        const widget = parseWidgetId(
          (event.target as HTMLElement).closest<HTMLElement>("[data-widget]")
            ?.dataset.widget,
        );
        if (widget) {
          event.dataTransfer.setData(widgetMime, widget);
          event.dataTransfer.effectAllowed = "copyMove";
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest(".island-context-menu"))
          setMenuOpen(false);
      }}
      onPointerEnter={(event) => {
        lastPointer.current = { x: event.clientX, y: event.clientY };
        if (closeTimer.current) {
          clearTimeout(closeTimer.current);
          closeTimer.current = undefined;
        }
        if (!hover && collapseGuard.current.active) {
          const moved = Math.hypot(
            event.clientX - collapseGuard.current.x,
            event.clientY - collapseGuard.current.y,
          );
          const rect = event.currentTarget.getBoundingClientRect();
          const inset = Math.min(
            event.clientX - rect.left,
            rect.right - event.clientX,
            event.clientY - rect.top,
            rect.bottom - event.clientY,
          );
          if (moved < 8 && inset < 8) return;
          collapseGuard.current.active = false;
        }
        const overClickable =
          widgetClickEnabled &&
          event.target instanceof Element &&
          Boolean(
            event.target.closest(
              ".island-widget.is-clickable,.island-compact-focus.is-clickable",
            ),
          );
        if (!hover && overClickable) {
          if (!openTimer.current) {
            openTimer.current = setTimeout(() => {
              openTimer.current = undefined;
              setHover(true);
            }, 320);
          }
          return;
        }
        if (openTimer.current) {
          clearTimeout(openTimer.current);
          openTimer.current = undefined;
        }
        setHover(true);
      }}
      onPointerMove={(event) => {
        lastPointer.current = { x: event.clientX, y: event.clientY };
        const overClickable =
          widgetClickEnabled &&
          event.target instanceof Element &&
          Boolean(
            event.target.closest(
              ".island-widget.is-clickable,.island-compact-focus.is-clickable",
            ),
          );
        if (!hover && collapseGuard.current.active) {
          const moved = Math.hypot(
            event.clientX - collapseGuard.current.x,
            event.clientY - collapseGuard.current.y,
          );
          const rect = event.currentTarget.getBoundingClientRect();
          const inset = Math.min(
            event.clientX - rect.left,
            rect.right - event.clientX,
            event.clientY - rect.top,
            rect.bottom - event.clientY,
          );
          if (moved < 8 && inset < 8) return;
          collapseGuard.current.active = false;
          if (overClickable) {
            if (!openTimer.current) {
              openTimer.current = setTimeout(() => {
                openTimer.current = undefined;
                setHover(true);
              }, 320);
            }
            return;
          }
          setHover(true);
          return;
        }
        if (!hover && openTimer.current && !overClickable) {
          clearTimeout(openTimer.current);
          openTimer.current = undefined;
          setHover(true);
        }
      }}
      onPointerLeave={(event) => {
        lastPointer.current = { x: event.clientX, y: event.clientY };
        const rect = event.currentTarget.getBoundingClientRect();
        const stillInFringe =
          event.relatedTarget !== null &&
          event.clientX >= rect.left - 4 &&
          event.clientX <= rect.right + 4 &&
          event.clientY >= rect.top - 4 &&
          event.clientY <= rect.bottom + 4;
        if (stillInFringe) return;
        if (openTimer.current) {
          clearTimeout(openTimer.current);
          openTimer.current = undefined;
        }
        if (closeTimer.current) return;
        closeTimer.current = setTimeout(() => {
          closeTimer.current = undefined;
          collapseGuard.current = {
            active: true,
            x: lastPointer.current.x,
            y: lastPointer.current.y,
          };
          setHover(false);
        }, 380);
      }}
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) setKeyboard(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setKeyboard(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          if (microphoneOpen) {
            setMicrophoneOpen(false);
            event.stopPropagation();
            return;
          }
          setMenuOpen(false);
          setPinned(false);
          if (closeTimer.current) {
            clearTimeout(closeTimer.current);
            closeTimer.current = undefined;
          }
          setHover(false);
          setKeyboard(false);
          (document.activeElement as HTMLElement)?.blur();
        }
      }}
    >
      <IslandBackdrop preferences={preferences} />
      {attachment && preferences.showBorder && (
        <svg
          ref={borderSvgRef}
          className="island-attachment-border"
          aria-hidden="true"
        >
          <path ref={borderPathRef} />
        </svg>
      )}
      <header
        ref={headerRef}
        className="island-header"
        onPointerDown={(event) => {
          if (
            event.button === 0 &&
            !(event.target as HTMLElement).closest("button,[draggable=true]")
          ) {
            event.preventDefault();
            onDrag?.();
          }
        }}
      >
        <div
          className="island-clockline"
          onDoubleClick={() => onOpenMain("timeline")}
        >
          <time dateTime={time.toISOString()}>{clock}</time>
          <span className="island-date">{date}</span>
          <span className="island-weekday">{weekday}</span>
        </div>
        {!expanded && locating && (
          <div className="island-locate-banner" role="status" aria-live="polite">
            <LocateFixed size={15} aria-hidden="true" />
            <span>灵动岛在这里</span>
          </div>
        )}
        {!expanded && !locating && transient.event && (
          <TransientEvent
            event={transient.event}
            onDismiss={transient.dismiss}
          />
        )}
        <CompactActivity
          media={
            compactMusic && !transient.event && !locating
              ? media.snapshot
              : null
          }
          artworkUrl={artwork.url}
          onArtworkError={artwork.onError}
          lyricLine={activeCompactLyric}
          showIslandLyrics={preferences.islandLyrics}
          spectrum={{
            gain: preferences.spectrumGain,
            smoothing: preferences.spectrumSmoothing,
            contrast: preferences.spectrumContrast,
          }}
          microphone={expanded ? undefined : snapshot?.microphone}
          expanded={expanded}
          microphoneOpen={microphoneOpen}
          onMicrophoneToggle={() => setMicrophoneOpen((value) => !value)}
          stale={media.stale}
        />
        <div
          className="island-compact-widgets"
          hidden={!expanded && (!!transient.event || locating)}
        >
          <WidgetStrip
            preferences={preferences}
            snapshot={snapshot}
            visible={expanded || (!transient.event && !locating)}
            editable={preview}
            onNavigate={widgetClickEnabled ? openFromCompactWidget : undefined}
          />
        </div>
        {!expanded && compactFocusVisible && (
          <CompactFocusPill
            remaining={focus.remaining}
            totalSeconds={focus.totalSeconds}
            onClick={
              widgetClickEnabled
                ? () => openFromCompactWidget({ tab: "focus" })
                : undefined
            }
          />
        )}
        <nav
          role="tablist"
          aria-label="灵动岛页面"
          className="island-pagination"
          inert={!expanded}
          aria-hidden={!expanded}
        >
          {(
            [
              ["media", "音乐"],
              ["shelf", "置物架"],
              ["overview", "状态"],
              ["quota", "额度"],
              ["focus", "专注"],
            ] as const
          ).map(([id, label], index, pages) => (
            <button
              key={id}
              role="tab"
              id={`island-tab-${id}`}
              aria-label={label}
              aria-controls="island-tabpanel"
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={(event) => {
                const next =
                  event.key === "ArrowRight"
                    ? (index + 1) % pages.length
                    : event.key === "ArrowLeft"
                      ? (index + pages.length - 1) % pages.length
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? pages.length - 1
                          : null;
                if (next !== null) {
                  event.preventDefault();
                  setTab(pages[next][0]);
                  document
                    .getElementById(`island-tab-${pages[next][0]}`)
                    ?.focus();
                }
              }}
            >
              <span className="island-page-dot" aria-hidden="true" />
              <span className="island-dot-label" aria-hidden="true">
                {label}
              </span>
            </button>
          ))}
        </nav>
        <div className="island-header-right">
          {expanded && media.snapshot?.track?.playing && !media.stale && (
            <button
              className="island-header-spectrum"
              title={`正在播放：${media.snapshot.track.title || "音乐"}`}
              aria-label={`正在播放：${media.snapshot.track.title || "音乐"}`}
              onClick={() => {
                if (tab !== "media") setTab("media");
              }}
            >
              <Spectrum
                active
                gain={preferences.spectrumGain}
                smoothing={preferences.spectrumSmoothing}
                contrast={preferences.spectrumContrast}
              />
            </button>
          )}
          {expanded && microphoneApps.length > 0 && (
            <button
              className="island-mic-indicator"
              title="麦克风使用情况"
              aria-label="麦克风使用情况"
              aria-expanded={microphoneOpen}
              aria-controls="island-microphone-details"
              onClick={() => setMicrophoneOpen((value) => !value)}
            >
              <SolidIcon name="mic" size={14} filled />
            </button>
          )}
          {tab !== "media" && !!queue.entries.length && (
            <button
              className="island-notice-badge"
              title={`${queue.entries.length} 条活动与提示`}
              aria-label={`${queue.entries.length} 条活动与提示`}
              aria-expanded={activityExpanded}
              onClick={() => {
                setActivityExpanded((value) => !value);
                setPinned(true);
              }}
            >
              <span aria-hidden="true">{queue.entries.length}</span>
            </button>
          )}
          <div className="island-header-actions">
            <button
              className="island-icon island-pin-btn"
              aria-label={pinned ? "取消固定" : "固定展开"}
              title={pinned ? "取消固定" : "固定展开"}
              aria-pressed={pinned}
              onClick={() => {
                setPinned((value) => !value);
                setKeyboard(false);
              }}
            >
              <SolidIcon name="pin" size={15} filled={pinned} />
            </button>
            <button
              className="island-icon island-settings-btn"
              aria-label="灵动岛设置"
              title="设置"
              onClick={() => onOpenMain("island")}
            >
              <SolidIcon name="gear" size={15.5} filled={false} />
            </button>
          </div>
        </div>
      </header>
      <div
        ref={contentRef}
        className="island-expanded-content"
        inert={!expanded}
        aria-hidden={!expanded}
      >
        {microphoneOpen && microphoneApps.length > 0 && (
          <section
            id="island-microphone-details"
            className="island-microphone-details"
            aria-label="麦克风使用详情"
          >
            <header>
              <span>
                <SolidIcon name="mic" size={14} filled />
                正在使用麦克风
              </span>
              <button
                aria-label="关闭麦克风详情"
                onClick={() => setMicrophoneOpen(false)}
              >
                <X size={14} />
              </button>
            </header>
            <ul>
              {[...new Set(microphoneApps)].map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </section>
        )}
        {tab !== "media" && transient.event && (
          <TransientEvent
            event={transient.event}
            onDismiss={transient.dismiss}
          />
        )}
        {tab !== "media" && (
          <ActivityCenter
            queue={queue}
            expanded={activityExpanded}
            onToggle={() => setActivityExpanded((value) => !value)}
            onView={(page) => {
              setTab(page);
              setPinned(true);
            }}
          />
        )}
        <div
          role="tabpanel"
          id="island-tabpanel"
          aria-labelledby={`island-tab-${tab}`}
          className="island-tabpanel"
        >
          <div hidden={tab !== "media"}>
            <MediaPage
              active={expanded && tab === "media"}
              media={media}
              artwork={artwork}
              lyrics={lyrics}
              islandLyricsEnabled={preferences.islandLyrics}
              onToggleIslandLyrics={
                onPreferencesChange
                  ? () =>
                      onPreferencesChange({
                        ...preferences,
                        islandLyrics: !preferences.islandLyrics,
                      })
                  : undefined
              }
            />
          </div>
          {content}
        </div>
      </div>
      {resizeError && (
        <span className="island-resize-error" role="status">
          {resizeError}
        </span>
      )}
      {(["e", "w"] as const).map((edge) => (
        <div
          key={edge}
          className={`island-resize-handle resize-${edge}`}
          role="separator"
          aria-label={`调整灵动岛大小 ${edge}`}
          aria-valuetext={`${size.width} × ${size.height}`}
          tabIndex={expanded ? 0 : -1}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            const bounds =
              event.currentTarget.parentElement!.getBoundingClientRect();
            gesture.current = {
              edge,
              x: event.screenX,
              y: event.screenY,
              ...sizeRef.current,
              scale:
                bounds.width / event.currentTarget.parentElement!.offsetWidth,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            setResizing(true);
          }}
          onPointerMove={(event) => {
            const start = gesture.current;
            if (!start) return;
            const dx = (event.screenX - start.x) / start.scale;
            applySize(
              {
                width: islandSize(
                  start.width + (start.edge === "e" ? dx : -dx),
                  320,
                ).width,
                height: sizeRef.current.height,
              },
              start.edge,
            );
          }}
          onPointerUp={(event) => {
            if (!gesture.current) return;
            gesture.current = null;
            setResizing(false);
            onSizeChange?.(sizeRef.current);
            event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onLostPointerCapture={() => {
            if (gesture.current) {
              gesture.current = null;
              setResizing(false);
              onSizeChange?.(sizeRef.current);
            }
          }}
          onKeyDown={(event) => {
            const dx =
              event.key === "ArrowRight"
                ? 10
                : event.key === "ArrowLeft"
                  ? -10
                  : 0;
            if (dx) {
              event.preventDefault();
              const next = {
                width: islandSize(size.width + dx, 320).width,
                height: sizeRef.current.height,
              };
              applySize(next, edge);
              onSizeChange?.(next);
            }
          }}
        />
      ))}
      {menuOpen && (
        <div
          className="island-context-menu"
          role="menu"
          aria-label="灵动岛操作"
        >
          <button
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onOpenMain("timeline");
            }}
          >
            打开 Tracel
          </button>
          <button
            role="menuitemcheckbox"
            aria-checked={pinned}
            onClick={() => {
              setPinned((value) => !value);
              setMenuOpen(false);
            }}
          >
            {pinned ? "取消固定" : "固定展开"}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onOpenMain("island");
            }}
          >
            设置
          </button>
          {onPreferencesChange && (
            <div
              className="island-scene-menu"
              role="group"
              aria-label="场景预设"
            >
              {layoutPresets.map((preset) => (
                <button
                  key={preset.id}
                  role="menuitemradio"
                  aria-checked={matchesPreset(preferences, preset.id)}
                  onClick={() => {
                    onPreferencesChange(applyPreset(preferences, preset.id));
                    setTab(preset.layout.startPage);
                    setMenuOpen(false);
                  }}
                >
                  {preset.name}场景
                </button>
              ))}
              <button
                role="menuitem"
                disabled={!preferences.previousLayout}
                onClick={() => {
                  const next = restoreLayout(preferences);
                  onPreferencesChange(next);
                  setTab(next.startPage);
                  setMenuOpen(false);
                }}
              >
                恢复上次布局
              </button>
            </div>
          )}
          {onClose && (
            <button role="menuitem" onClick={onClose}>
              关闭灵动岛
            </button>
          )}
        </div>
      )}
      {focus.running && (
        <div
          className="island-focus-progress"
          style={
            {
              "--focus-progress": `${Math.max(0, Math.min(100, 100 * (1 - focus.remaining / Math.max(focus.remaining, focus.totalSeconds))))}%`,
            } as CSSProperties
          }
        />
      )}
    </section>
  );
}
