import { getLocalTimeZone, getZonedParts, parseDateKey, formatDateKey } from "@tracel/calendar/time";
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
  Home,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Button } from "../components/ui/Button";
import { getLaneDefaultTitle } from "./catalog";
import {
  WORLDTIME_STORAGE_KEY,
  addDaysToDateKey,
  buildHomeDayStartUtc,
  buildLaneCells,
  computeColumnOverlap,
  formatCellHour,
  formatDurationMinutes,
  formatFullDateLabel,
  formatRelativeOffset,
  formatSelectionCopyText,
  formatShortMonthDay,
  formatTimeClock,
  formatUtcOffset,
  getNowFraction,
  getOffsetMinutes,
  getSelectionBoundsUtc,
  getTimeZoneAbbr,
  loadWorldTimeState,
  makeLaneId,
  reorderLanes,
  saveWorldTimeState,
  todayDateKey,
  type TimeSelection,
  type WorldTimeLane,
  type WorldTimeState,
} from "./model";
import { TimeZoneAddPopover } from "./TimeZoneAddPopover";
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
  const [selectedDateKey, setSelectedDateKey] = useState(() => {
    const homeZone =
      state.lanes.find((l) => l.id === state.homeId)?.timeZone ?? systemTimeZone;
    return todayDateKey(Date.now(), homeZone);
  });
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [hoverCol, setHoverCol] = useState<number | null>(null);
  const [selection, setSelection] = useState<TimeSelection | null>(null);
  const [editingLaneId, setEditingLaneId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [copied, setCopied] = useState(false);

  const lanesWrapRef = useRef<HTMLDivElement>(null);
  const laneRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [dragReorder, setDragReorder] = useState<DragReorderState | null>(null);
  const rangeDragRef = useRef<RangeDragState | null>(null);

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

  const homeLane = useMemo(
    () => state.lanes.find((l) => l.id === state.homeId) ?? state.lanes[0],
    [state.lanes, state.homeId],
  );
  const homeTimeZone = homeLane?.timeZone ?? systemTimeZone;
  const homeTodayKey = useMemo(
    () => todayDateKey(nowMs, homeTimeZone),
    [nowMs, homeTimeZone],
  );
  const isToday = selectedDateKey === homeTodayKey;

  const homeStartUtc = useMemo(
    () => buildHomeDayStartUtc(selectedDateKey, homeTimeZone),
    [selectedDateKey, homeTimeZone],
  );

  const homeOffsetAtRef = useMemo(
    () => getOffsetMinutes(homeTimeZone, homeStartUtc + 12 * 3_600_000),
    [homeTimeZone, homeStartUtc],
  );

  const lanesCells = useMemo(
    () =>
      state.lanes.map((lane) =>
        buildLaneCells(lane.timeZone, selectedDateKey, homeStartUtc),
      ),
    [state.lanes, selectedDateKey, homeStartUtc],
  );

  const columnOverlaps = useMemo(
    () => computeColumnOverlap(lanesCells),
    [lanesCells],
  );

  const nowFraction = useMemo(
    () => getNowFraction(nowMs, homeStartUtc),
    [nowMs, homeStartUtc],
  );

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

  // Pointer-based range selection across 24h grid cells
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
    const wasSameSingleCell =
      selection !== null &&
      selection.startCol === colIndex &&
      selection.endCol === colIndex &&
      selection.startMinuteOffset === 0 &&
      selection.endMinuteOffset === 0;
    rangeDragRef.current = {
      anchorCol: colIndex,
      moved: false,
      wasSameSingleCell,
    };
    setSelection({
      startCol: colIndex,
      endCol: colIndex,
      startMinuteOffset: 0,
      endMinuteOffset: 0,
    });
  };

  const enterCellRange = (colIndex: number) => {
    setHoverCol(colIndex);
    const drag = rangeDragRef.current;
    if (!drag) return;
    if (colIndex !== drag.anchorCol) {
      drag.moved = true;
    }
    setSelection({
      startCol: Math.min(drag.anchorCol, colIndex),
      endCol: Math.max(drag.anchorCol, colIndex),
      startMinuteOffset: 0,
      endMinuteOffset: 0,
    });
  };

  // Pointer-based vertical lane reordering (zoom-aware)
  const computeTargetIndex = useCallback(
    (dragIndex: number, offsetY: number, scale: number, rowMids: number[]): number => {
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
    return getSelectionBoundsUtc(selection, homeStartUtc);
  }, [selection, homeStartUtc]);

  const copySummary = useCallback(async () => {
    const bounds = selectionBounds ?? {
      startUtcMs:
        hoverCol !== null
          ? homeStartUtc + hoverCol * 3_600_000
          : Math.floor(nowMs / 60_000) * 60_000,
      endUtcMs:
        (hoverCol !== null
          ? homeStartUtc + hoverCol * 3_600_000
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
    hoverCol,
    homeStartUtc,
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
        const nextOffset = Math.max(-30, Math.min(45, prev.startMinuteOffset + delta));
        const next = { ...prev, startMinuteOffset: nextOffset };
        const bounds = getSelectionBoundsUtc(next, homeStartUtc);
        if (bounds.endUtcMs - bounds.startUtcMs < 15 * 60_000) return prev;
        return next;
      }
      const nextOffset = Math.max(-45, Math.min(30, prev.endMinuteOffset + delta));
      const next = { ...prev, endMinuteOffset: nextOffset };
      const bounds = getSelectionBoundsUtc(next, homeStartUtc);
      if (bounds.endUtcMs - bounds.startUtcMs < 15 * 60_000) return prev;
      return next;
    });
  };

  const selectedCalendarDate = useMemo(() => {
    const { year, month, day } = parseDateKey(selectedDateKey);
    return new Date(year, month - 1, day);
  }, [selectedDateKey]);

  const selectionOverlayStyle = useMemo<CSSProperties | undefined>(() => {
    if (!selection) return undefined;
    const minCol = Math.min(selection.startCol, selection.endCol);
    const maxCol = Math.max(selection.startCol, selection.endCol);
    const startColFrac = minCol + selection.startMinuteOffset / 60;
    const endColFrac = maxCol + 1 + selection.endMinuteOffset / 60;
    const clampedStart = Math.max(0, startColFrac);
    const clampedEnd = Math.min(24, endColFrac);
    return {
      left: `${(clampedStart / 24) * 100}%`,
      width: `${Math.max(0.5, ((clampedEnd - clampedStart) / 24) * 100)}%`,
    };
  }, [selection]);

  return (
    <section className="wt-root" aria-label={t("World time")}>
      <header className="wt-toolbar" data-tauri-drag-region>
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
              onClick={() =>
                setSelectedDateKey((prev) => addDaysToDateKey(prev, -1))
              }
            >
              <ChevronLeft size={15} />
            </Button>
            <Button
              variant="ghost"
              className={`wt-today-btn${isToday ? " is-today" : ""}`}
              onClick={() => setSelectedDateKey(homeTodayKey)}
            >
              {t("Today")}
            </Button>
            <Button
              variant="ghost"
              className="tx-icon-button"
              aria-label={t("Next day")}
              title={t("Next day")}
              onClick={() =>
                setSelectedDateKey((prev) => addDaysToDateKey(prev, 1))
              }
            >
              <ChevronRight size={15} />
            </Button>
            <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
              <PopoverTrigger asChild>
                <button type="button" className="wt-date-trigger">
                  <CalendarDays size={14} />
                  <span>{formatFullDateLabel(selectedDateKey, locale)}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent className="wt-date-popover" align="start">
                <Calendar
                  mode="single"
                  selected={selectedCalendarDate}
                  defaultMonth={selectedCalendarDate}
                  onSelect={(date) => {
                    if (!date) return;
                    setSelectedDateKey(
                      formatDateKey(
                        date.getFullYear(),
                        date.getMonth() + 1,
                        date.getDate(),
                      ),
                    );
                    setDatePickerOpen(false);
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>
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

          <Button
            variant="ghost"
            className={`wt-toggle-btn${copied ? " copied" : ""}`}
            onClick={() => void copySummary()}
            title={
              selection
                ? t("Copy selected time range")
                : t("Copy current time across all zones")
            }
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? t("Copied") : t("Copy")}</span>
          </Button>
        </div>
      </header>

      <div className="wt-body">
        <div className="wt-header-row">
          <div className="wt-header-meta">
            <span className="wt-header-ref">
              {t("Home")}:{" "}
              <strong>{homeLane ? getLaneDisplayName(homeLane) : "—"}</strong>
            </span>
            <span className="wt-header-hint">
              {t("Drag handle to reorder · Drag cells to compare")}
            </span>
          </div>
          <div className="wt-overlap-strip" aria-label={t("Working hours overlap")}>
            {columnOverlaps.map((col, idx) => {
              const overlapClass = state.showOverlap
                ? ` is-${col.quality}`
                : "";
              const isHovered = hoverCol === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  className={`wt-overlap-cell${overlapClass}${isHovered ? " hovered" : ""}`}
                  title={t("{work}/{total} in working hours (09:00–17:59)")
                    .replace("{work}", String(col.workCount))
                    .replace("{total}", String(col.total))}
                  onMouseEnter={() => setHoverCol(idx)}
                  onMouseLeave={() => setHoverCol(null)}
                  onClick={() =>
                    setSelection((prev) =>
                      prev &&
                      prev.startCol === idx &&
                      prev.endCol === idx &&
                      prev.startMinuteOffset === 0 &&
                      prev.endMinuteOffset === 0
                        ? null
                        : {
                            startCol: idx,
                            endCol: idx,
                            startMinuteOffset: 0,
                            endMinuteOffset: 0,
                          },
                    )
                  }
                >
                  {state.showOverlap && <span className="wt-overlap-bar" />}
                </button>
              );
            })}
          </div>
        </div>

        <div
          ref={lanesWrapRef}
          className={`wt-lanes${dragReorder ? " is-reordering" : ""}`}
          onMouseLeave={() => {
            if (!rangeDragRef.current) setHoverCol(null);
          }}
        >
          <div className="wt-lanes-overlay-bounds" aria-hidden="true">
            {nowFraction !== null && (
              <div
                className="wt-now-line"
                style={{ left: `${(nowFraction / 24) * 100}%` }}
              >
                <span className="wt-now-dot" />
              </div>
            )}
            {hoverCol !== null && (
              <div
                className="wt-hover-col"
                style={{
                  left: `${(hoverCol / 24) * 100}%`,
                  width: `${100 / 24}%`,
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
              hoverCol !== null
                ? homeStartUtc + hoverCol * 3_600_000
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
            const laneOffset = getOffsetMinutes(
              lane.timeZone,
              homeStartUtc + 12 * 3_600_000,
            );
            const utcOffsetLabel = formatUtcOffset(laneOffset);
            const abbr = getTimeZoneAbbr(
              lane.timeZone,
              homeStartUtc + 12 * 3_600_000,
            );
            const relOffset = formatRelativeOffset(laneOffset, homeOffsetAtRef);
            const homeRefDateKey =
              hoverCol !== null
                ? formatDateKey(
                    getZonedParts(refUtcMs, homeTimeZone).year,
                    getZonedParts(refUtcMs, homeTimeZone).month,
                    getZonedParts(refUtcMs, homeTimeZone).day,
                  )
                : selectedDateKey;
            const clockDayDelta =
              cells.find((c) => c.dateKey === laneDateKey)?.dayDelta ?? 0;
            const dateBadge = formatShortMonthDay(laneDateKey, locale);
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
                <div className="wt-lane-info">
                  <button
                    type="button"
                    className="wt-lane-handle"
                    aria-label={t("Drag to reorder {name}").replace(
                      "{name}",
                      displayName,
                    )}
                    title={t("Drag to reorder · Alt+Up/Down")}
                    onPointerDown={(event) => {
                      if (event.button !== 0 || state.lanes.length <= 1) return;
                      const laneEl = laneRefs.current[index];
                      if (!laneEl) return;
                      event.preventDefault();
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
                      if (!dragReorder || dragReorder.dragIndex !== index) return;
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
                      if (!dragReorder || dragReorder.dragIndex !== index) return;
                      event.currentTarget.releasePointerCapture(event.pointerId);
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
                      <button
                        type="button"
                        className={`wt-home-pin${isHome ? " active" : ""}`}
                        aria-label={
                          isHome ? t("Home time zone") : t("Set as home")
                        }
                        title={isHome ? t("Home time zone") : t("Set as home")}
                        onClick={() => handleSetHome(lane.id)}
                      >
                        <Home size={12} />
                      </button>

                      {editingLaneId === lane.id ? (
                        <input
                          type="text"
                          className="wt-lane-rename-input"
                          value={editingDraft}
                          autoFocus
                          aria-label={t("Rename time zone")}
                          onChange={(event) => setEditingDraft(event.target.value)}
                          onBlur={() => handleCommitLabel(lane.id, editingDraft)}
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
                          title={`${displayName} (${lane.timeZone})`}
                          onDoubleClick={() => {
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
                    <span
                      className={`wt-lane-clock${hoverCol !== null ? " is-preview" : ""}`}
                    >
                      {clockText}
                    </span>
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

                  <div className="wt-lane-actions">
                    <button
                      type="button"
                      className="wt-lane-action-btn"
                      aria-label={t("Rename")}
                      title={t("Rename")}
                      onClick={() => {
                        setEditingLaneId(lane.id);
                        setEditingDraft(displayName);
                      }}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="wt-lane-action-btn danger"
                      disabled={state.lanes.length <= 1}
                      aria-label={t("Remove")}
                      title={t("Remove")}
                      onClick={() => handleRemoveLane(lane.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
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
                    const isSelected =
                      selection !== null &&
                      cell.colIndex >=
                        Math.min(selection.startCol, selection.endCol) &&
                      cell.colIndex <=
                        Math.max(selection.startCol, selection.endCol);
                    const showDateTag =
                      cell.isDayChange || (cell.colIndex === 0 && cell.isMidnight);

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
                        onPointerEnter={() => enterCellRange(cell.colIndex)}
                      >
                        {showDateTag && (
                          <span className="wt-cell-date">
                            {formatShortMonthDay(cell.dateKey, locale)}
                          </span>
                        )}
                        <span className="wt-cell-hour">
                          {formatted.primary}
                          {formatted.suffix && (
                            <small>{formatted.suffix}</small>
                          )}
                        </span>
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
          className="wt-selection-bar"
          aria-label={t("Selected time range")}
        >
          <div className="wt-selection-controls">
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
            <div className="wt-selection-actions">
              <Button
                variant="secondary"
                className="wt-selection-copy"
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
          </div>

          <div className="wt-selection-chips">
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
                    {formatShortMonthDay(startDk, locale)}
                    {endDk !== startDk
                      ? ` → ${formatShortMonthDay(endDk, locale)}`
                      : ""}
                  </span>
                </div>
              );
            })}
          </div>
        </footer>
      )}
    </section>
  );
}
