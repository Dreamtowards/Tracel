import {
  formatDateKey,
  getLocalTimeZone,
  getZonedParts,
  parseDateKey,
} from "@tracel/calendar/time";
import { useI18n } from "@tracel/timeline";
import { Calendar } from "@tracel/timeline/desktop/components/ui/Calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@tracel/timeline/desktop/components/ui/Popover";
import {
  Briefcase,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  GripVertical,
  RotateCcw,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Button } from "../components/ui/Button";
import { Slider } from "../components/ui/Slider";
import { Switch } from "../components/ui/Switch";
import { getLaneDefaultTitle } from "./catalog";
import {
  DEFAULT_DAY_NIGHT_CONTRAST,
  DEFAULT_INFO_WIDTH,
  DEFAULT_MAP_HEIGHT,
  DEFAULT_VISIBLE_HOURS,
  MAX_INFO_WIDTH,
  MAX_VISIBLE_HOURS,
  MIN_INFO_WIDTH,
  MIN_MAP_HEIGHT,
  MIN_VISIBLE_HOURS,
  WORLDTIME_STORAGE_KEY,
  buildCenteredNowViewStartUtc,
  buildHomeDayStartUtc,
  buildLaneCells,
  clampInfoWidth,
  clampMapHeight,
  clampVisibleHours,
  computeColumnOverlap,
  computeZoomedViewStartUtc,
  createSelectionFromCols,
  formatCellHour,
  formatDurationMinutes,
  formatFullDateLabel,
  formatLaneDateLabel,
  formatRelativeOffset,
  formatSelectionCopyText,
  formatTimeClock,
  formatUtcOffset,
  formatWeekdayShort,
  getNowFraction,
  getOffsetMinutes,
  getSelectionBoundsUtc,
  getTimeZoneAbbr,
  loadWorldTimeState,
  makeLaneId,
  reorderLanes,
  saveWorldTimeState,
  type TimeSelection,
  type WorldTimeLane,
  type WorldTimeState,
} from "./model";
import { TimeZoneAddPopover } from "./TimeZoneAddPopover";
import { WorldDayNightMap } from "./WorldDayNightMap";
import "./worldtime.css";

interface DragReorderState {
  dragIndex: number;
  startY: number;
  offsetY: number;
  scale: number;
  targetIndex: number;
  rowMids: number[];
}

interface RangeDragState {
  anchorCol: number;
  moved: boolean;
  wasSameSingleCell: boolean;
}

interface PanState {
  pointerId: number;
  startX: number;
  startViewStartUtc: number;
  pxPerHour: number;
}

export default function WorldTimeView() {
  const { t, locale } = useI18n();
  const [systemTimeZone, setSystemTimeZone] = useState(() => getLocalTimeZone());
  const [state, setState] = useState<WorldTimeState>(() =>
    loadWorldTimeState(
      typeof window !== "undefined" ? window.localStorage : null,
      getLocalTimeZone(),
    ),
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [viewStartUtc, setViewStartUtc] = useState(() => {
    const homeZone =
      state.lanes.find((l) => l.id === state.homeId)?.timeZone ?? systemTimeZone;
    return buildCenteredNowViewStartUtc(
      Date.now(),
      homeZone,
      state.visibleHours,
    );
  });
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [hoverCol, setHoverCol] = useState<number | null>(null);
  const [selection, setSelection] = useState<TimeSelection | null>(null);
  const [editingLaneId, setEditingLaneId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isResizingInfo, setIsResizingInfo] = useState(false);
  const [isResizingMap, setIsResizingMap] = useState(false);
  const [availableMapHeight, setAvailableMapHeight] = useState<number | null>(null);
  const mapHeight = Math.min(state.mapHeight, availableMapHeight ?? Infinity);

  const rootRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLElement>(null);
  const selectionBarRef = useRef<HTMLElement>(null);
  const selectionChipsRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const overlapStripRef = useRef<HTMLDivElement>(null);
  const laneRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [dragReorder, setDragReorder] = useState<DragReorderState | null>(null);
  const rangeDragRef = useRef<RangeDragState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const infoResizeRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    scale: number;
  } | null>(null);
  const mapResizeRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    scale: number;
  } | null>(null);
  const zoomSnapshotRef = useRef({
    visibleHours: state.visibleHours,
    viewStartUtc,
  });
  zoomSnapshotRef.current = { visibleHours: state.visibleHours, viewStartUtc };

  // Sync system timezone on window focus & tick live clock cleanly.
  useEffect(() => {
    const updateClock = () => setNowMs(Date.now());
    const timer = window.setInterval(() => {
      if (!document.hidden) updateClock();
    }, 10_000);
    const onFocus = () => {
      setSystemTimeZone(getLocalTimeZone());
      updateClock();
    };
    const onVisibility = () => {
      if (!document.hidden) updateClock();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Persist state & synchronize across detached page windows.
  useEffect(() => {
    saveWorldTimeState(
      typeof window !== "undefined" ? window.localStorage : null,
      state,
    );
  }, [state]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== WORLDTIME_STORAGE_KEY) return;
      setState(loadWorldTimeState(window.localStorage, systemTimeZone));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [systemTimeZone]);

  // Escape clears selection or editing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (editingLaneId) {
          setEditingLaneId(null);
        } else if (selection) {
          setSelection(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingLaneId, selection]);

  // Wheel zoom over the timeline grid area.
  useEffect(() => {
    const bodyEl = bodyRef.current;
    if (!bodyEl) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement | null)?.closest(".wt-world-map-section")) {
        return;
      }
      const gridRect = overlapStripRef.current?.getBoundingClientRect();
      if (!gridRect || gridRect.width <= 0) return;
      if (event.clientX < gridRect.left || event.clientX > gridRect.right) {
        return;
      }
      const direction = event.deltaY > 0 ? 1 : event.deltaY < 0 ? -1 : 0;
      if (direction === 0) return;

      event.preventDefault();
      const { visibleHours: oldHours, viewStartUtc: oldStart } =
        zoomSnapshotRef.current;
      const step = Math.abs(event.deltaY) >= 120 ? 4 : 2;
      const newHours = clampVisibleHours(oldHours + direction * step);
      if (newHours === oldHours) return;

      const anchorRatio = Math.max(
        0,
        Math.min(1, (event.clientX - gridRect.left) / gridRect.width),
      );
      const nextStart = computeZoomedViewStartUtc(
        oldStart,
        oldHours,
        newHours,
        anchorRatio,
      );
      zoomSnapshotRef.current = {
        visibleHours: newHours,
        viewStartUtc: nextStart,
      };
      setState((prev) =>
        prev.visibleHours === newHours
          ? prev
          : { ...prev, visibleHours: newHours },
      );
      setViewStartUtc(nextStart);
    };

    bodyEl.addEventListener("wheel", onWheel, { passive: false });
    return () => bodyEl.removeEventListener("wheel", onWheel);
  }, []);

  const homeLane = useMemo(
    () => state.lanes.find((l) => l.id === state.homeId) ?? state.lanes[0],
    [state.lanes, state.homeId],
  );
  const homeTimeZone = homeLane?.timeZone ?? systemTimeZone;

  const viewMidUtc = viewStartUtc + Math.floor(state.visibleHours / 2) * 3_600_000;
  const anchorDateKey = useMemo(() => {
    const p = getZonedParts(viewMidUtc, homeTimeZone);
    return formatDateKey(p.year, p.month, p.day);
  }, [viewMidUtc, homeTimeZone]);

  const homeOffsetAtRef = useMemo(
    () => getOffsetMinutes(homeTimeZone, viewMidUtc),
    [homeTimeZone, viewMidUtc],
  );

  const lanesCells = useMemo(
    () =>
      state.lanes.map((lane) =>
        buildLaneCells(
          lane.timeZone,
          anchorDateKey,
          viewStartUtc,
          state.visibleHours,
        ),
      ),
    [state.lanes, anchorDateKey, viewStartUtc, state.visibleHours],
  );

  const columnOverlaps = useMemo(
    () => computeColumnOverlap(lanesCells, state.visibleHours),
    [lanesCells, state.visibleHours],
  );

  const nowFraction = useMemo(
    () => getNowFraction(nowMs, viewStartUtc, state.visibleHours),
    [nowMs, viewStartUtc, state.visibleHours],
  );
  const isToday = nowFraction !== null;
  const activeHoverCol =
    isPanning || dragReorder !== null ? null : hoverCol;

  const existingZoneSet = useMemo(
    () => new Set(state.lanes.map((lane) => lane.timeZone)),
    [state.lanes],
  );

  const getLaneDisplayName = useCallback(
    (lane: WorldTimeLane) =>
      lane.customLabel?.trim() || getLaneDefaultTitle(lane.timeZone, locale),
    [locale],
  );

  const handleAddLane = useCallback((timeZone: string) => {
    setState((prev) => {
      if (prev.lanes.some((l) => l.timeZone === timeZone)) return prev;
      const existingIds = new Set(prev.lanes.map((l) => l.id));
      const id = makeLaneId(timeZone, existingIds);
      return {
        ...prev,
        lanes: [...prev.lanes, { id, timeZone }],
      };
    });
  }, []);

  const handleRemoveLane = useCallback((laneId: string) => {
    setState((prev) => {
      if (prev.lanes.length <= 1) return prev;
      const lanes = prev.lanes.filter((l) => l.id !== laneId);
      const homeId = prev.homeId === laneId ? lanes[0].id : prev.homeId;
      return { ...prev, lanes, homeId };
    });
  }, []);

  const handleSetHome = useCallback((laneId: string) => {
    setState((prev) => ({ ...prev, homeId: laneId }));
  }, []);

  const handleCommitLabel = useCallback((laneId: string, value: string) => {
    const trimmed = value.trim();
    setState((prev) => ({
      ...prev,
      lanes: prev.lanes.map((lane) =>
        lane.id === laneId
          ? { ...lane, customLabel: trimmed || undefined }
          : lane,
      ),
    }));
    setEditingLaneId(null);
  }, []);

  const handleMoveLane = useCallback((fromIndex: number, toIndex: number) => {
    setState((prev) => ({
      ...prev,
      lanes: reorderLanes(prev.lanes, fromIndex, toIndex),
    }));
  }, []);

  // Pointer-based range selection across grid cells
  useEffect(() => {
    const handlePointerUp = () => {
      if (!rangeDragRef.current) return;
      const drag = rangeDragRef.current;
      rangeDragRef.current = null;
      if (!drag.moved && drag.wasSameSingleCell) {
        setSelection(null);
      }
    };
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, []);

  const startCellRange = (colIndex: number) => {
    const colStart = viewStartUtc + colIndex * 3_600_000;
    const wasSameSingleCell =
      selection !== null &&
      selection.startUtcMs === colStart &&
      selection.endUtcMs === colStart + 3_600_000;
    rangeDragRef.current = {
      anchorCol: colIndex,
      moved: false,
      wasSameSingleCell,
    };
    setSelection(createSelectionFromCols(colIndex, colIndex, viewStartUtc));
  };

  const enterCellRange = (colIndex: number) => {
    setHoverCol(colIndex);
    const drag = rangeDragRef.current;
    if (!drag) return;
    if (colIndex !== drag.anchorCol) {
      drag.moved = true;
    }
    setSelection(createSelectionFromCols(drag.anchorCol, colIndex, viewStartUtc));
  };

  // Middle-mouse button timeline panning
  const startTimelinePan = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 1) return;
    const gridRect = overlapStripRef.current?.getBoundingClientRect();
    if (!gridRect || gridRect.width <= 0 || event.clientX < gridRect.left) return;
    event.preventDefault();
    setHoverCol(null);
    const pxPerHour = gridRect.width / state.visibleHours;
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startViewStartUtc: viewStartUtc,
      pxPerHour,
    };
    setIsPanning(true);
  };

  const moveTimelinePan = (event: React.PointerEvent<HTMLElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const deltaHours = Math.round(-(event.clientX - pan.startX) / pan.pxPerHour);
    setViewStartUtc(pan.startViewStartUtc + deltaHours * 3_600_000);
  };

  const endTimelinePan = (event: React.PointerEvent<HTMLElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panRef.current = null;
    setIsPanning(false);
  };

  // Resizable left header column width (zoom-aware)
  const startInfoResize = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const bodyEl = bodyRef.current;
    const scale =
      bodyEl && bodyEl.offsetWidth > 0
        ? bodyEl.getBoundingClientRect().width / bodyEl.offsetWidth
        : 1;
    event.currentTarget.setPointerCapture(event.pointerId);
    infoResizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: state.infoWidth,
      scale,
    };
    setIsResizingInfo(true);
  };

  const moveInfoResize = (event: React.PointerEvent<HTMLElement>) => {
    const drag = infoResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const nextWidth = clampInfoWidth(
      drag.startWidth + (event.clientX - drag.startX) / drag.scale,
    );
    setState((prev) =>
      prev.infoWidth === nextWidth ? prev : { ...prev, infoWidth: nextWidth },
    );
  };

  const endInfoResize = (event: React.PointerEvent<HTMLElement>) => {
    const drag = infoResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    infoResizeRef.current = null;
    setIsResizingInfo(false);
  };

  // Resizable bottom world map height (zoom-aware)
  const resizeMap = (height: number) => {
    const nextHeight = clampMapHeight(Math.min(height, availableMapHeight ?? Infinity));
    setState((prev) =>
      prev.mapHeight === nextHeight ? prev : { ...prev, mapHeight: nextHeight },
    );
  };

  const startMapResize = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const scale = handle.getBoundingClientRect().height / handle.offsetHeight;
    handle.setPointerCapture(event.pointerId);
    mapResizeRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: mapHeight,
      scale: scale || 1,
    };
    setIsResizingMap(true);
  };

  const moveMapResize = (event: React.PointerEvent<HTMLElement>) => {
    const drag = mapResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    resizeMap(drag.startHeight - (event.clientY - drag.startY) / drag.scale);
  };

  const endMapResize = (event: React.PointerEvent<HTMLElement>) => {
    const drag = mapResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    mapResizeRef.current = null;
    setIsResizingMap(false);
  };

  // Pointer-based vertical lane reordering (zoom-aware)
  const computeTargetIndex = useCallback(
    (
      dragIndex: number,
      offsetY: number,
      scale: number,
      rowMids: number[],
    ): number => {
      const originMid = rowMids[dragIndex];
      if (originMid === undefined) return dragIndex;
      const draggedCenterY = originMid + offsetY * scale;
      let target = 0;
      for (let i = 0; i < rowMids.length; i += 1) {
        if (i === dragIndex) continue;
        if (draggedCenterY > rowMids[i]) target += 1;
      }
      return Math.max(0, Math.min(rowMids.length - 1, target));
    },
    [],
  );

  const selectionBounds = useMemo(() => {
    if (!selection) return null;
    return getSelectionBoundsUtc(selection);
  }, [selection]);
  const hasSelectionBar = selectionBounds !== null;

  useLayoutEffect(() => {
    const root = rootRef.current;
    const toolbar = toolbarRef.current;
    const selectionBar = selectionBarRef.current;
    if (!root || !toolbar) return;

    const updateAvailableHeight = () => {
      const occupiedHeight = toolbar.offsetHeight + (selectionBar?.offsetHeight ?? 0);
      setAvailableMapHeight(Math.max(0, root.clientHeight - occupiedHeight));
    };
    updateAvailableHeight();

    const observer = new ResizeObserver(updateAvailableHeight);
    observer.observe(root);
    observer.observe(toolbar);
    if (selectionBar) observer.observe(selectionBar);
    return () => observer.disconnect();
  }, [hasSelectionBar]);

  useEffect(() => {
    const chips = selectionChipsRef.current;
    if (!chips) return;

    const onWheel = (event: WheelEvent) => {
      if (event.deltaX || !event.deltaY || event.ctrlKey || event.shiftKey) return;
      if (chips.scrollWidth <= chips.clientWidth) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? chips.clientWidth : 1;
      chips.scrollLeft += event.deltaY * unit;
    };
    chips.addEventListener("wheel", onWheel, { passive: false });
    return () => chips.removeEventListener("wheel", onWheel);
  }, [hasSelectionBar]);

  const copySummary = useCallback(async () => {
    const bounds = selectionBounds ?? {
      startUtcMs:
        activeHoverCol !== null
          ? viewStartUtc + activeHoverCol * 3_600_000
          : Math.floor(nowMs / 60_000) * 60_000,
      endUtcMs:
        (activeHoverCol !== null
          ? viewStartUtc + activeHoverCol * 3_600_000
          : Math.floor(nowMs / 60_000) * 60_000) + 3_600_000,
    };
    const text = formatSelectionCopyText(
      state.lanes,
      homeLane?.id ?? state.homeId,
      bounds.startUtcMs,
      bounds.endUtcMs,
      state.hourFormat,
      locale,
      getLaneDisplayName,
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }, [
    selectionBounds,
    activeHoverCol,
    viewStartUtc,
    nowMs,
    state.lanes,
    state.homeId,
    state.hourFormat,
    homeLane,
    locale,
    getLaneDisplayName,
  ]);

  const adjustSelectionMinutes = (edge: "start" | "end", delta: number) => {
    setSelection((prev) => {
      if (!prev) return prev;
      if (edge === "start") {
        const nextStart = prev.startUtcMs + delta * 60_000;
        if (prev.endUtcMs - nextStart < 15 * 60_000) return prev;
        return { ...prev, startUtcMs: nextStart };
      }
      const nextEnd = prev.endUtcMs + delta * 60_000;
      if (nextEnd - prev.startUtcMs < 15 * 60_000) return prev;
      return { ...prev, endUtcMs: nextEnd };
    });
  };

  const selectedCalendarDate = useMemo(() => {
    const { year, month, day } = parseDateKey(anchorDateKey);
    return new Date(year, month - 1, day);
  }, [anchorDateKey]);

  const selectionOverlayStyle = useMemo<CSSProperties | undefined>(() => {
    if (!selectionBounds) return undefined;
    const startColFrac = (selectionBounds.startUtcMs - viewStartUtc) / 3_600_000;
    const endColFrac = (selectionBounds.endUtcMs - viewStartUtc) / 3_600_000;
    const clampedStart = Math.max(0, startColFrac);
    const clampedEnd = Math.min(state.visibleHours, endColFrac);
    if (clampedEnd <= clampedStart) return undefined;
    return {
      left: `${(clampedStart / state.visibleHours) * 100}%`,
      width: `${((clampedEnd - clampedStart) / state.visibleHours) * 100}%`,
    };
  }, [selectionBounds, viewStartUtc, state.visibleHours]);

  const densityClass =
    state.visibleHours >= 52
      ? " wt-density-dense"
      : state.visibleHours >= 36
        ? " wt-density-compact"
        : "";

  const rootStyle = {
    "--wt-contrast": state.dayNightContrast / 100,
    "--wt-cols": state.visibleHours,
    "--wt-info-width": `${state.infoWidth}px`,
  } as CSSProperties;

  return (
    <section
      ref={rootRef}
      className={`wt-root${densityClass}${isPanning ? " is-panning" : ""}${isResizingInfo ? " is-resizing-info" : ""}${isResizingMap ? " is-resizing-map" : ""}`}
      style={rootStyle}
      aria-label={t("World time")}
    >
      <header ref={toolbarRef} className="wt-toolbar" data-tauri-drag-region>
        <div className="wt-toolbar-left">
          <TimeZoneAddPopover
            existingZones={existingZoneSet}
            nowMs={nowMs}
            hourFormat={state.hourFormat}
            onAdd={handleAddLane}
          />
          <div className="wt-date-nav">
            <Button
              variant="ghost"
              className="tx-icon-button"
              aria-label={t("Previous day")}
              title={t("Previous day")}
              onClick={() => setViewStartUtc((prev) => prev - 24 * 3_600_000)}
            >
              <ChevronLeft size={15} />
            </Button>
            <Button
              variant="ghost"
              className="tx-icon-button"
              aria-label={t("Next day")}
              title={t("Next day")}
              onClick={() => setViewStartUtc((prev) => prev + 24 * 3_600_000)}
            >
              <ChevronRight size={15} />
            </Button>
            <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
              <PopoverTrigger asChild>
                <button type="button" className="wt-date-trigger">
                  <CalendarDays size={14} />
                  <span>{formatFullDateLabel(anchorDateKey, locale)}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent className="wt-date-popover" align="start">
                <Calendar
                  mode="single"
                  selected={selectedCalendarDate}
                  defaultMonth={selectedCalendarDate}
                  onSelect={(date) => {
                    if (!date) return;
                    const pickedKey = formatDateKey(
                      date.getFullYear(),
                      date.getMonth() + 1,
                      date.getDate(),
                    );
                    setViewStartUtc(buildHomeDayStartUtc(pickedKey, homeTimeZone));
                    setDatePickerOpen(false);
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>
          <Button
            variant="ghost"
            className={`wt-today-btn${isToday ? " is-today" : ""}`}
            onClick={() =>
              setViewStartUtc(
                buildCenteredNowViewStartUtc(
                  nowMs,
                  homeTimeZone,
                  state.visibleHours,
                ),
              )
            }
          >
            {t("Today")}
          </Button>
        </div>

        <div className="wt-toolbar-right">
          <div
            className="tx-segmented wt-format-toggle"
            role="group"
            aria-label={t("Time format")}
          >
            {(["24h", "12h"] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                className={state.hourFormat === fmt ? "active" : ""}
                aria-pressed={state.hourFormat === fmt}
                onClick={() =>
                  setState((prev) => ({ ...prev, hourFormat: fmt }))
                }
              >
                {fmt}
              </button>
            ))}
          </div>

          <Button
            variant="ghost"
            className={`wt-toggle-btn${state.showOverlap ? " active" : ""}`}
            aria-pressed={state.showOverlap}
            title={t("Highlight shared working hours (09:00–17:59)")}
            onClick={() =>
              setState((prev) => ({ ...prev, showOverlap: !prev.showOverlap }))
            }
          >
            <Briefcase size={13} />
            <span>{t("Work hours")}</span>
          </Button>

          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                className="tx-icon-button wt-settings-btn"
                title={t("World time settings")}
                aria-label={t("World time settings")}
              >
                <Settings size={14} />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="wt-settings-popover" align="end">
              <div className="wt-settings-row">
                <label htmlFor="wt-setting-weekday">{t("Show weekday")}</label>
                <Switch
                  id="wt-setting-weekday"
                  checked={state.showWeekday}
                  onCheckedChange={(checked) =>
                    setState((prev) => ({ ...prev, showWeekday: checked }))
                  }
                />
              </div>

              <div className="wt-settings-row">
                <label htmlFor="wt-setting-worldmap">{t("Show world map")}</label>
                <Switch
                  id="wt-setting-worldmap"
                  checked={state.showWorldMap}
                  onCheckedChange={(checked) =>
                    setState((prev) => ({ ...prev, showWorldMap: checked }))
                  }
                />
              </div>

              <div className="wt-settings-row">
                <label htmlFor="wt-setting-soft-terminator">
                  {t("Gradient terminator")}
                </label>
                <Switch
                  id="wt-setting-soft-terminator"
                  checked={state.softTerminator}
                  onCheckedChange={(checked) =>
                    setState((prev) => ({ ...prev, softTerminator: checked }))
                  }
                />
              </div>

              <div className="wt-settings-block">
                <div className="wt-settings-head">
                  <label htmlFor="wt-setting-contrast">
                    {t("Day/night contrast")}
                  </label>
                  <span className="wt-settings-val">
                    {state.dayNightContrast}%
                  </span>
                </div>
                <div className="wt-settings-slider-row">
                  <Slider
                    id="wt-setting-contrast"
                    aria-label={t("Day/night contrast")}
                    min={0}
                    max={100}
                    step={5}
                    value={[state.dayNightContrast]}
                    onValueChange={([val]) => {
                      if (typeof val === "number") {
                        setState((prev) => ({ ...prev, dayNightContrast: val }));
                      }
                    }}
                  />
                  <Button
                    variant="ghost"
                    className="wt-settings-reset"
                    disabled={
                      state.dayNightContrast === DEFAULT_DAY_NIGHT_CONTRAST
                    }
                    title={t("Reset")}
                    aria-label={t("Reset")}
                    onClick={() =>
                      setState((prev) => ({
                        ...prev,
                        dayNightContrast: DEFAULT_DAY_NIGHT_CONTRAST,
                      }))
                    }
                  >
                    <RotateCcw size={12} />
                  </Button>
                </div>
              </div>

              <div className="wt-settings-block">
                <div className="wt-settings-head">
                  <label htmlFor="wt-setting-span">{t("Timeline span")}</label>
                  <span className="wt-settings-val">
                    {state.visibleHours}h
                  </span>
                </div>
                <div className="wt-settings-slider-row">
                  <Slider
                    id="wt-setting-span"
                    aria-label={t("Timeline span")}
                    min={MIN_VISIBLE_HOURS}
                    max={MAX_VISIBLE_HOURS}
                    step={2}
                    value={[state.visibleHours]}
                    onValueChange={([val]) => {
                      if (typeof val === "number") {
                        const newHours = clampVisibleHours(val);
                        setViewStartUtc((prevStart) =>
                          computeZoomedViewStartUtc(
                            prevStart,
                            state.visibleHours,
                            newHours,
                            0.5,
                          ),
                        );
                        setState((prev) => ({
                          ...prev,
                          visibleHours: newHours,
                        }));
                      }
                    }}
                  />
                  <Button
                    variant="ghost"
                    className="wt-settings-reset"
                    disabled={state.visibleHours === DEFAULT_VISIBLE_HOURS}
                    title={t("Reset")}
                    aria-label={t("Reset")}
                    onClick={() => {
                      setViewStartUtc((prevStart) =>
                        computeZoomedViewStartUtc(
                          prevStart,
                          state.visibleHours,
                          DEFAULT_VISIBLE_HOURS,
                          0.5,
                        ),
                      );
                      setState((prev) => ({
                        ...prev,
                        visibleHours: DEFAULT_VISIBLE_HOURS,
                      }));
                    }}
                  >
                    <RotateCcw size={12} />
                  </Button>
                </div>
              </div>

              <div className="wt-settings-block wt-settings-action-row">
                <Button
                  variant="secondary"
                  className={`wt-settings-copy-btn${copied ? " copied" : ""}`}
                  onClick={() => void copySummary()}
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  <span>
                    {copied
                      ? t("Copied")
                      : selection
                        ? t("Copy selected time range")
                        : t("Copy current time across all zones")}
                  </span>
                </Button>
              </div>

              <p className="wt-settings-help">
                {t("Middle-drag to pan · Wheel to zoom")}
              </p>
            </PopoverContent>
          </Popover>
        </div>
      </header>

      <div ref={bodyRef} className="wt-body">
        <div className="wt-header-row">
          <div className="wt-header-meta">
            <span className="wt-header-ref">
              {t("Home")}:{" "}
              <span className="wt-header-ref-name">
                {homeLane ? getLaneDisplayName(homeLane) : "—"}
              </span>
            </span>
            <span className="wt-header-span">{state.visibleHours}h</span>
            <div
              className="wt-info-resizer"
              role="separator"
              tabIndex={0}
              aria-label={t("Resize header width")}
              aria-orientation="vertical"
              aria-valuemin={MIN_INFO_WIDTH}
              aria-valuemax={MAX_INFO_WIDTH}
              aria-valuenow={state.infoWidth}
              title={t("Drag to resize · Double-click to reset")}
              onPointerDown={startInfoResize}
              onPointerMove={moveInfoResize}
              onPointerUp={endInfoResize}
              onPointerCancel={endInfoResize}
              onLostPointerCapture={() => {
                infoResizeRef.current = null;
                setIsResizingInfo(false);
              }}
              onDoubleClick={() =>
                setState((prev) => ({ ...prev, infoWidth: DEFAULT_INFO_WIDTH }))
              }
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  setState((prev) => ({
                    ...prev,
                    infoWidth: clampInfoWidth(prev.infoWidth - 10),
                  }));
                } else if (event.key === "ArrowRight") {
                  event.preventDefault();
                  setState((prev) => ({
                    ...prev,
                    infoWidth: clampInfoWidth(prev.infoWidth + 10),
                  }));
                }
              }}
            />
          </div>
          <div
            ref={overlapStripRef}
            className="wt-overlap-strip"
            aria-label={t("Working hours overlap")}
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onPointerDown={startTimelinePan}
            onPointerMove={moveTimelinePan}
            onPointerUp={endTimelinePan}
            onPointerCancel={endTimelinePan}
            onLostPointerCapture={endTimelinePan}
          >
            {columnOverlaps.map((col, idx) => {
              const isHovered = activeHoverCol === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  className={`wt-overlap-cell${isHovered ? " hovered" : ""}`}
                  title={t("{work}/{total} in working hours (09:00–17:59)")
                    .replace("{work}", String(col.workCount))
                    .replace("{total}", String(col.total))}
                  onMouseEnter={() => {
                    if (!isPanning && dragReorder === null) setHoverCol(idx);
                  }}
                  onMouseLeave={() => setHoverCol(null)}
                  onClick={() => {
                    const colStart = viewStartUtc + idx * 3_600_000;
                    setSelection((prev) =>
                      prev &&
                      prev.startUtcMs === colStart &&
                      prev.endUtcMs === colStart + 3_600_000
                        ? null
                        : createSelectionFromCols(idx, idx, viewStartUtc),
                    );
                  }}
                >
                  {state.showOverlap && col.workCount > 0 && (
                    <span
                      className="wt-overlap-bar"
                      style={{
                        height: `${3 + col.workRatio * 13}px`,
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div
          className={`wt-lanes${dragReorder ? " is-reordering" : ""}`}
          onMouseDown={(event) => {
            if (event.button === 1) event.preventDefault();
          }}
          onAuxClick={(event) => {
            if (event.button === 1) event.preventDefault();
          }}
          onPointerDown={startTimelinePan}
          onPointerMove={moveTimelinePan}
          onPointerUp={endTimelinePan}
          onPointerCancel={endTimelinePan}
          onLostPointerCapture={endTimelinePan}
          onMouseLeave={() => {
            if (!rangeDragRef.current) setHoverCol(null);
          }}
        >
          <div className="wt-lanes-overlay-bounds" aria-hidden="true">
            {nowFraction !== null && (
              <div
                className="wt-now-line"
                style={{
                  left: `${(nowFraction / state.visibleHours) * 100}%`,
                }}
              >
                <span className="wt-now-dot" />
              </div>
            )}
            {activeHoverCol !== null && activeHoverCol < state.visibleHours && (
              <div
                className="wt-hover-col"
                style={{
                  left: `${(activeHoverCol / state.visibleHours) * 100}%`,
                  width: `${100 / state.visibleHours}%`,
                }}
              />
            )}
            {selectionOverlayStyle && (
              <div className="wt-selection-col" style={selectionOverlayStyle} />
            )}
          </div>

          {state.lanes.map((lane, index) => {
            const cells = lanesCells[index] ?? [];
            const isHome = lane.id === (homeLane?.id ?? state.homeId);
            const displayName = getLaneDisplayName(lane);
            const refUtcMs =
              activeHoverCol !== null
                ? viewStartUtc + activeHoverCol * 3_600_000
                : nowMs;
            const laneParts = getZonedParts(refUtcMs, lane.timeZone);
            const laneDateKey = formatDateKey(
              laneParts.year,
              laneParts.month,
              laneParts.day,
            );
            const clockText = formatTimeClock(
              laneParts.hour,
              laneParts.minute,
              state.hourFormat,
            );
            const laneOffset = getOffsetMinutes(lane.timeZone, viewMidUtc);
            const utcOffsetLabel = formatUtcOffset(laneOffset);
            const abbr = getTimeZoneAbbr(lane.timeZone, viewMidUtc);
            const relOffset = formatRelativeOffset(laneOffset, homeOffsetAtRef);
            const homeRefDateKey =
              activeHoverCol !== null
                ? formatDateKey(
                    getZonedParts(refUtcMs, homeTimeZone).year,
                    getZonedParts(refUtcMs, homeTimeZone).month,
                    getZonedParts(refUtcMs, homeTimeZone).day,
                  )
                : anchorDateKey;
            const clockDayDelta =
              cells.find((c) => c.dateKey === laneDateKey)?.dayDelta ?? 0;
            const dateBadge = formatLaneDateLabel(
              laneDateKey,
              locale,
              state.showWeekday,
            );
            const isDraggingThis = dragReorder?.dragIndex === index;
            const dropGap =
              dragReorder && dragReorder.targetIndex !== dragReorder.dragIndex
                ? dragReorder.targetIndex < dragReorder.dragIndex
                  ? dragReorder.targetIndex
                  : dragReorder.targetIndex + 1
                : null;
            const showDropBefore = dropGap === index;
            const showDropAfter =
              index === state.lanes.length - 1 &&
              dropGap === state.lanes.length;

            return (
              <div
                key={lane.id}
                ref={(el) => {
                  laneRefs.current[index] = el;
                }}
                className={`wt-lane${isHome ? " is-home" : ""}${isDraggingThis ? " is-dragging" : ""}${showDropBefore ? " drop-before" : ""}${showDropAfter ? " drop-after" : ""}`}
                style={
                  isDraggingThis && dragReorder
                    ? { transform: `translateY(${dragReorder.offsetY}px)` }
                    : undefined
                }
              >
                <div
                  className="wt-lane-info"
                  title={isHome ? t("Home time zone") : t("Click to set as home")}
                  onClick={() => handleSetHome(lane.id)}
                >
                  <button
                    type="button"
                    className="wt-lane-handle"
                    aria-label={t("Drag to reorder {name}").replace(
                      "{name}",
                      displayName,
                    )}
                    title={t("Drag to reorder · Alt+Up/Down")}
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={(event) => {
                      if (event.button !== 0 || state.lanes.length <= 1) return;
                      const laneEl = laneRefs.current[index];
                      if (!laneEl) return;
                      event.preventDefault();
                      event.stopPropagation();
                      setHoverCol(null);
                      const rect = laneEl.getBoundingClientRect();
                      const scale = rect.height / laneEl.offsetHeight || 1;
                      const rowMids = state.lanes.map((_, i) => {
                        const r = laneRefs.current[i]?.getBoundingClientRect();
                        return r ? r.top + r.height / 2 : 0;
                      });
                      event.currentTarget.setPointerCapture(event.pointerId);
                      setDragReorder({
                        dragIndex: index,
                        startY: event.clientY,
                        offsetY: 0,
                        scale,
                        targetIndex: index,
                        rowMids,
                      });
                    }}
                    onPointerMove={(event) => {
                      if (!dragReorder || dragReorder.dragIndex !== index)
                        return;
                      const offsetY =
                        (event.clientY - dragReorder.startY) / dragReorder.scale;
                      const targetIndex = computeTargetIndex(
                        index,
                        offsetY,
                        dragReorder.scale,
                        dragReorder.rowMids,
                      );
                      setDragReorder((prev) =>
                        prev ? { ...prev, offsetY, targetIndex } : null,
                      );
                    }}
                    onPointerUp={(event) => {
                      if (!dragReorder || dragReorder.dragIndex !== index)
                        return;
                      event.currentTarget.releasePointerCapture(
                        event.pointerId,
                      );
                      const { dragIndex, targetIndex } = dragReorder;
                      setDragReorder(null);
                      if (targetIndex !== dragIndex) {
                        handleMoveLane(dragIndex, targetIndex);
                      }
                    }}
                    onLostPointerCapture={() => {
                      setDragReorder(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.altKey && event.key === "ArrowUp") {
                        event.preventDefault();
                        handleMoveLane(index, Math.max(0, index - 1));
                      } else if (event.altKey && event.key === "ArrowDown") {
                        event.preventDefault();
                        handleMoveLane(
                          index,
                          Math.min(state.lanes.length - 1, index + 1),
                        );
                      }
                    }}
                  >
                    <GripVertical size={14} />
                  </button>

                  <div className="wt-lane-meta">
                    <div className="wt-lane-title-row">
                      {editingLaneId === lane.id ? (
                        <input
                          type="text"
                          className="wt-lane-rename-input"
                          value={editingDraft}
                          autoFocus
                          aria-label={t("Rename time zone")}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) =>
                            setEditingDraft(event.target.value)
                          }
                          onBlur={() =>
                            handleCommitLabel(lane.id, editingDraft)
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              handleCommitLabel(lane.id, editingDraft);
                            } else if (event.key === "Escape") {
                              event.preventDefault();
                              setEditingLaneId(null);
                            }
                          }}
                        />
                      ) : (
                        <span
                          className="wt-lane-name"
                          title={t("Click to rename")}
                          onClick={(event) => {
                            event.stopPropagation();
                            setEditingLaneId(lane.id);
                            setEditingDraft(displayName);
                          }}
                        >
                          {displayName}
                        </span>
                      )}
                    </div>

                    <div className="wt-lane-sub-row">
                      <span className="wt-lane-tz">
                        {utcOffsetLabel}
                        {abbr !== utcOffsetLabel ? ` · ${abbr}` : ""}
                      </span>
                      <span
                        className={`wt-lane-rel${isHome ? " is-home" : ""}`}
                      >
                        {isHome ? t("Home") : relOffset}
                      </span>
                    </div>
                  </div>

                  <div className="wt-lane-clock-col">
                    <div className="wt-lane-clock-top">
                      <button
                        type="button"
                        className="wt-lane-delete-btn"
                        disabled={state.lanes.length <= 1}
                        aria-label={t("Remove")}
                        title={t("Remove")}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleRemoveLane(lane.id);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                      <span
                        className={`wt-lane-clock${activeHoverCol !== null ? " is-preview" : ""}`}
                      >
                        {clockText}
                      </span>
                    </div>
                    <span className="wt-lane-date">
                      {dateBadge}
                      {laneDateKey !== homeRefDateKey && clockDayDelta !== 0 && (
                        <em className="wt-day-delta">
                          {clockDayDelta > 0
                            ? `+${clockDayDelta}d`
                            : `${clockDayDelta}d`}
                        </em>
                      )}
                    </span>
                  </div>

                  <div
                    className="wt-info-resizer"
                    aria-hidden="true"
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={startInfoResize}
                    onPointerMove={moveInfoResize}
                    onPointerUp={endInfoResize}
                    onPointerCancel={endInfoResize}
                    onLostPointerCapture={() => {
                      infoResizeRef.current = null;
                      setIsResizingInfo(false);
                    }}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      setState((prev) => ({
                        ...prev,
                        infoWidth: DEFAULT_INFO_WIDTH,
                      }));
                    }}
                  />
                </div>

                <div
                  className="wt-lane-grid"
                  role="row"
                  aria-label={displayName}
                >
                  {cells.map((cell) => {
                    const formatted = formatCellHour(
                      cell.hour,
                      cell.minute,
                      state.hourFormat,
                    );
                    const cellEndUtc = cell.utcMs + 3_600_000;
                    const isSelected =
                      selectionBounds !== null &&
                      cell.utcMs < selectionBounds.endUtcMs &&
                      cellEndUtc > selectionBounds.startUtcMs;
                    const showDateTag =
                      cell.isDayChange ||
                      (cell.colIndex === 0 && cell.isMidnight);

                    return (
                      <div
                        key={cell.colIndex}
                        role="gridcell"
                        aria-selected={isSelected}
                        className={`wt-cell band-${cell.band}${showDateTag ? " is-day-start" : ""}${cell.isMidnight ? " is-midnight" : ""}${cell.isDstTransition ? " is-dst" : ""}${isSelected ? " is-selected" : ""}`}
                        title={
                          cell.isDstTransition
                            ? t("Daylight saving transition")
                            : undefined
                        }
                        onPointerDown={(event) => {
                          if (event.button !== 0) return;
                          event.preventDefault();
                          startCellRange(cell.colIndex);
                        }}
                        onPointerEnter={() => {
                          if (!isPanning && dragReorder === null) {
                            enterCellRange(cell.colIndex);
                          }
                        }}
                      >
                        {showDateTag && (
                          <span className="wt-cell-date">
                            {parseDateKey(cell.dateKey).day}
                          </span>
                        )}
                        <span className="wt-cell-hour">
                          {formatted.primary}
                          {formatted.suffix && (
                            <small>{formatted.suffix}</small>
                          )}
                        </span>
                        {showDateTag && state.showWeekday && (
                          <span className="wt-cell-weekday">
                            {formatWeekdayShort(cell.dateKey, locale)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {selection && selectionBounds && (
        <footer
          ref={selectionBarRef}
          className="wt-selection-bar"
          aria-label={t("Selected time range")}
        >
          <span className="wt-selection-duration">
            {formatDurationMinutes(
              (selectionBounds.endUtcMs - selectionBounds.startUtcMs) /
                60_000,
              locale,
            )}
          </span>
          <div className="wt-selection-nudges">
            <span className="wt-nudge-group">
              <small>{t("Start")}</small>
              <button
                type="button"
                onClick={() => adjustSelectionMinutes("start", -30)}
              >
                −30m
              </button>
              <button
                type="button"
                onClick={() => adjustSelectionMinutes("start", 30)}
              >
                +30m
              </button>
            </span>
            <span className="wt-nudge-group">
              <small>{t("End")}</small>
              <button
                type="button"
                onClick={() => adjustSelectionMinutes("end", -30)}
              >
                −30m
              </button>
              <button
                type="button"
                onClick={() => adjustSelectionMinutes("end", 30)}
              >
                +30m
              </button>
            </span>
          </div>
          <div
            ref={selectionChipsRef}
            className="wt-selection-chips"
            role="region"
            aria-label={t("Time zones")}
            tabIndex={0}
          >
            {state.lanes.map((lane) => {
              const startParts = getZonedParts(
                selectionBounds.startUtcMs,
                lane.timeZone,
              );
              const endParts = getZonedParts(
                selectionBounds.endUtcMs,
                lane.timeZone,
              );
              const startDk = formatDateKey(
                startParts.year,
                startParts.month,
                startParts.day,
              );
              const endDk = formatDateKey(
                endParts.year,
                endParts.month,
                endParts.day,
              );
              const startStr = formatTimeClock(
                startParts.hour,
                startParts.minute,
                state.hourFormat,
              );
              const endStr = formatTimeClock(
                endParts.hour,
                endParts.minute,
                state.hourFormat,
              );
              const isHome = lane.id === (homeLane?.id ?? state.homeId);

              return (
                <div
                  key={lane.id}
                  className={`wt-selection-chip${isHome ? " is-home" : ""}`}
                >
                  <span className="wt-chip-name">
                    {getLaneDisplayName(lane)}
                  </span>
                  <span className="wt-chip-time">
                    {startStr} – {endStr}
                  </span>
                  <span className="wt-chip-date">
                    {formatLaneDateLabel(startDk, locale, state.showWeekday)}
                    {endDk !== startDk
                      ? ` → ${formatLaneDateLabel(endDk, locale, state.showWeekday)}`
                      : ""}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="wt-selection-actions">
            <Button
              variant="secondary"
              className="wt-selection-copy"
              aria-label={copied ? t("Copied") : t("Copy times")}
              title={copied ? t("Copied") : t("Copy times")}
              onClick={() => void copySummary()}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? t("Copied") : t("Copy times")}</span>
            </Button>
            <Button
              variant="ghost"
              className="tx-icon-button"
              aria-label={t("Clear selection")}
              title={t("Clear selection")}
              onClick={() => setSelection(null)}
            >
              <X size={14} />
            </Button>
          </div>
        </footer>
      )}

      {state.showWorldMap && (
        <>
          <div
            className="wt-map-resizer"
            role="separator"
            aria-orientation="horizontal"
            aria-label={t("Resize map height")}
            aria-valuemin={Math.min(MIN_MAP_HEIGHT, availableMapHeight ?? Infinity)}
            aria-valuemax={availableMapHeight ?? undefined}
            aria-valuenow={mapHeight}
            tabIndex={0}
            title={t("Drag to resize · Double-click to reset")}
            onPointerDown={startMapResize}
            onPointerMove={moveMapResize}
            onPointerUp={endMapResize}
            onPointerCancel={endMapResize}
            onLostPointerCapture={() => {
              mapResizeRef.current = null;
              setIsResizingMap(false);
            }}
            onDoubleClick={() =>
              setState((prev) => ({ ...prev, mapHeight: DEFAULT_MAP_HEIGHT }))
            }
            onKeyDown={(event) => {
              if (event.key === "ArrowUp") {
                event.preventDefault();
                resizeMap(mapHeight + 16);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                resizeMap(mapHeight - 16);
              }
            }}
          />
          <WorldDayNightMap
            lanes={state.lanes}
            homeId={homeLane?.id ?? state.homeId}
            referenceUtcMs={
              activeHoverCol !== null
                ? viewStartUtc + activeHoverCol * 3_600_000
                : selectionBounds
                  ? selectionBounds.startUtcMs
                  : nowMs
            }
            isPreview={activeHoverCol !== null || selectionBounds !== null}
            hourFormat={state.hourFormat}
            softTerminator={state.softTerminator}
            height={mapHeight}
            getDisplayName={getLaneDisplayName}
            onSelectHome={handleSetHome}
          />
        </>
      )}
    </section>
  );
}
