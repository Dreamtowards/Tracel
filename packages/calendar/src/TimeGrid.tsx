import { useI18n } from "@tracel/timeline";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@tracel/timeline/desktop/components/ui/ContextMenu";
import { Check, CircleCheckBig, Pencil, Repeat, RotateCcw, Strikethrough, Trash2 } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEventHandler, type ReactNode, type Ref } from "react";
import { DragTimeReadout } from "./DragTimeReadout";
import { parseEventDescription, parseEventTitle } from "./eventAnnotations";
import type { EventAnchorRect } from "./EventFields";
import { layoutDaySegments } from "./layout";
import { useCalendarPrivacy } from "./CalendarPrivacy";
import { EVENT_COLORS, type EventCardStyle, type EventDraft, type ExpandedEventInstance } from "./model";
import {
  addDaysToDateKey,
  adjustHexColor,
  calendarDragStep,
  clampHourHeight,
  clampVisibleDays,
  diffDateKeys,
  formatClock,
  formatHourLabel,
  formatMinutesAsClock,
  getContrastTextColor,
  getCreationMinuteRange,
  getZonedParts,
  layoutAllDayBars,
  localDayEndMs,
  localDayStartMs,
  parseDateKey,
  resolveAllDayDragDates,
  snapCalendarMinute,
  splitInstanceByDays,
  zonedPartsToUtcMs,
  type AllDayDragMode,
  type CalendarDragStep,
  type DayTimedSegment,
} from "./time";

const ALL_DAY_ROW_HEIGHT = 24;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MIN_EVENT_CARD_HEIGHT = 8;

type DragPointer = { clientX: number; clientY: number; step: CalendarDragStep };

type DragState = DragPointer & (
  | {
      mode: "create";
      pointerId: number;
      col: number;
      anchorStartMinute: number;
      anchorEndMinute: number;
      currentMinute: number;
    }
  | {
      mode: "move-creation";
      pointerId: number;
      draft: EventDraft;
      downX: number;
      downY: number;
      offsetMinutes: number;
      segmentOffsetMs: number;
      previewCol: number;
      previewStartMinute: number;
      active: boolean;
    }
  | {
      mode: "move";
      pointerId: number;
      instance: ExpandedEventInstance;
      anchorRect: EventAnchorRect;
      downX: number;
      downY: number;
      offsetMinutes: number;
      segmentOffsetMs: number;
      previewCol: number;
      previewStartMinute: number;
      active: boolean;
    }
  | {
      mode: "resize-end";
      pointerId: number;
      instance: ExpandedEventInstance;
      col: number;
      dateKey: string;
      startMinute: number;
      previewEndMinute: number;
      offsetMinutes: number;
      active: boolean;
      downY: number;
    }
  | {
      mode: "resize-creation-end";
      pointerId: number;
      draft: EventDraft;
      col: number;
      dateKey: string;
      startMinute: number;
      previewEndMinute: number;
      offsetMinutes: number;
      active: boolean;
      downY: number;
    }
  | {
      mode: "resize-start";
      pointerId: number;
      instance: ExpandedEventInstance;
      col: number;
      dateKey: string;
      endMinute: number;
      previewStartMinute: number;
      offsetMinutes: number;
      active: boolean;
      downY: number;
    }
  | {
      mode: "resize-creation-start";
      pointerId: number;
      draft: EventDraft;
      col: number;
      dateKey: string;
      endMinute: number;
      previewStartMinute: number;
      offsetMinutes: number;
      active: boolean;
      downY: number;
    }
);

type AllDayDragState = {
  mode: AllDayDragMode;
  pointerId: number;
  instance: ExpandedEventInstance;
  anchorRect: EventAnchorRect;
  lane: number;
  downX: number;
  downY: number;
  downCol: number;
  previewCol: number;
  active: boolean;
};

function creationAdjustDraft(drag: DragState): EventDraft | null {
  switch (drag.mode) {
    case "move-creation":
    case "resize-creation-start":
    case "resize-creation-end":
      return drag.draft;
    default:
      return null;
  }
}

function dragPointer(event: Pick<PointerEvent, "clientX" | "clientY" | "ctrlKey" | "shiftKey">): DragPointer {
  return { clientX: event.clientX, clientY: event.clientY, step: calendarDragStep(event) };
}

function toAnchorRect(el: HTMLElement): EventAnchorRect {
  const r = el.getBoundingClientRect();
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

function minuteToUtcMs(dateKey: string, minute: number, viewerTz: string): number {
  if (minute >= 1440) {
    return localDayEndMs(dateKey, viewerTz);
  }
  const { year, month, day } = parseDateKey(dateKey);
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return zonedPartsToUtcMs({ year, month, day, hour: h, minute: m, second: 0 }, viewerTz);
}

function formatTimeRange(startMs: number, endMs: number, tz: string, use24Hour: boolean): string {
  return `${formatTimeAt(startMs, tz, use24Hour)} – ${formatTimeAt(endMs, tz, use24Hour)}`;
}

function formatTimeAt(ms: number, tz: string, use24Hour: boolean): string {
  const { hour, minute } = getZonedParts(ms, tz);
  return formatClock(hour, minute, use24Hour);
}

function formatCompactMinute(minute: number, use24Hour: boolean): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(minute)));
  const h24 = Math.floor(clamped / 60) % 24;
  const m = clamped % 60;
  if (use24Hour) {
    return `${String(h24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  const period = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}${period}` : `${h12}:${String(m).padStart(2, "0")}${period}`;
}

function formatCompactStartTime(startMs: number, tz: string, use24Hour: boolean): string {
  const s = getZonedParts(startMs, tz);
  return formatCompactMinute(s.hour * 60 + s.minute, use24Hour);
}

function getEventCardLayoutFlags(durationMinutes: number, hourHeight: number) {
  const segHeightPx = (durationMinutes / 60) * hourHeight;
  return {
    segHeightPx,
    isCompact: segHeightPx < 24,
    isTiny: segHeightPx < 15,
    isTall: segHeightPx >= 36,
    showTwoLineTime: segHeightPx >= 32,
  };
}

export function TimeGrid({
  visibleDays,
  hourHeight,
  use24Hour,
  eventStyle,
  eventSaturation,
  eventLightness,
  onHourHeightChange,
  onVisibleDaysChange,
  onPanDays,
  visibleDateKeys,
  renderDateKeys,
  todayKey,
  viewerTz,
  timeZoneControl,
  instances,
  nowMs,
  initialScrollMinute = null,
  onScrollPositionChange,
  isQuickPopoverOpen = false,
  creationPreview = null,
  creationColor = "#55B080",
  onSelectDateKey,
  onOpenEvent,
  onCreateRange,
  onMoveCreation,
  onMoveOrResize,
  onMoveOrResizeAllDay,
  onChangeEventColor,
  onToggleStrike,
  onDeleteEvent,
  onToggleTask,
}: {
  visibleDays: number;
  hourHeight: number;
  use24Hour: boolean;
  eventStyle: EventCardStyle;
  eventSaturation: number;
  eventLightness: number;
  onHourHeightChange: (next: number) => void;
  onVisibleDaysChange: (next: number) => void;
  onPanDays: (deltaDays: number) => void;
  visibleDateKeys: readonly string[];
  renderDateKeys: readonly string[];
  todayKey: string;
  viewerTz: string;
  timeZoneControl: ReactNode;
  instances: readonly ExpandedEventInstance[];
  nowMs: number;
  initialScrollMinute?: number | null;
  onScrollPositionChange?: (minute: number) => void;
  isQuickPopoverOpen?: boolean;
  creationPreview?: EventDraft | null;
  creationColor?: string;
  onSelectDateKey: (dateKey: string) => void;
  onOpenEvent: (instance: ExpandedEventInstance, anchorRect?: EventAnchorRect) => void;
  onCreateRange: (draft: {
    isAllDay: boolean;
    startMs: number;
    endMs: number;
    startDate: string;
    endDate: string;
  }, anchorRect: EventAnchorRect) => void;
  onMoveCreation?: (startMs: number, endMs: number, anchorRect: EventAnchorRect) => void;
  onMoveOrResize: (
    instance: ExpandedEventInstance,
    nextStartMs: number,
    nextEndMs: number,
  ) => void;
  onMoveOrResizeAllDay?: (
    instance: ExpandedEventInstance,
    nextStartDate: string,
    nextEndDate: string,
  ) => void;
  onChangeEventColor: (instance: ExpandedEventInstance, color: string | null) => void;
  onToggleStrike?: (instance: ExpandedEventInstance) => void;
  onDeleteEvent: (instance: ExpandedEventInstance) => void;
  onToggleTask?: (taskId: string, completed: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const { text } = useCalendarPrivacy();
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const gridColsRef = useRef<HTMLDivElement>(null);
  const allDayTrackRef = useRef<HTMLDivElement>(null);
  const didAutoScrollRef = useRef(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [allDayDrag, setAllDayDrag] = useState<AllDayDragState | null>(null);
  const dragGhostRef = useRef<HTMLDivElement>(null);
  const allDayGhostRef = useRef<HTMLDivElement>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [isPanSettling, setIsPanSettling] = useState(false);
  const panRef = useRef<{
    pointerId: number;
    startClientY: number;
    startScrollTop: number;
    scale: number;
    lastStepClientX: number;
    lastClientX: number;
    colWidthViewport: number;
  } | null>(null);
  const pendingPanXRef = useRef<number | null>(null);
  const pendingSettleRef = useRef(false);
  const settleRafRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const totalHeight = hourHeight * 24;

  const clearPanSettle = () => {
    if (settleRafRef.current !== null) {
      window.cancelAnimationFrame(settleRafRef.current);
      settleRafRef.current = null;
    }
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  };

  const triggerPanSettleToZero = () => {
    clearPanSettle();
    setIsPanSettling(false);
    settleRafRef.current = window.requestAnimationFrame(() => {
      settleRafRef.current = null;
      setIsPanSettling(true);
    });
  };

  useEffect(() => () => clearPanSettle(), []);

  useLayoutEffect(() => {
    if (!isPanSettling) return;
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;
    // Commit the transition rule at the current --cal-pan-x before animating to 0px.
    void scrollEl.offsetWidth;
    settleRafRef.current = window.requestAnimationFrame(() => {
      settleRafRef.current = null;
      scrollRef.current?.style.setProperty("--cal-pan-x", "0px");
      settleTimerRef.current = window.setTimeout(() => {
        setIsPanSettling(false);
        settleTimerRef.current = null;
      }, 180);
    });
  }, [isPanSettling]);

  useLayoutEffect(() => {
    const scrollEl = scrollRef.current;
    if (pendingPanXRef.current !== null && scrollEl) {
      const nextPanX = pendingPanXRef.current;
      pendingPanXRef.current = null;
      scrollEl.style.setProperty("--cal-pan-x", `${nextPanX.toFixed(1)}px`);
      void scrollEl.offsetWidth;
    }
    if (pendingSettleRef.current) {
      pendingSettleRef.current = false;
      triggerPanSettleToZero();
    }
  }, [renderDateKeys]);

  const zoomStateRef = useRef({
    hourHeight,
    visibleDays,
    onHourHeightChange,
    onVisibleDaysChange,
  });
  zoomStateRef.current = {
    hourHeight,
    visibleDays,
    onHourHeightChange,
    onVisibleDaysChange,
  };
  const zoomAnchorRef = useRef<{ oldHeight: number; pointerInBodyCssY: number } | null>(null);
  const horizAccumRef = useRef(0);

  useLayoutEffect(() => {
    if (didAutoScrollRef.current || !scrollRef.current) return;
    didAutoScrollRef.current = true;
    const nowParts = getZonedParts(Date.now(), viewerTz);
    const targetHour = nowParts.hour >= 7 && nowParts.hour <= 20 ? nowParts.hour - 1 : 8;
    scrollRef.current.scrollTop = Math.max(0, (initialScrollMinute ?? targetHour * 60) / 60 * hourHeight);
    onScrollPositionChange?.(scrollRef.current.scrollTop / hourHeight * 60);
  }, [viewerTz, hourHeight, initialScrollMinute, onScrollPositionChange]);

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    const scrollEl = scrollRef.current;
    if (!anchor || !scrollEl) return;
    zoomAnchorRef.current = null;
    if (anchor.oldHeight !== hourHeight) {
      scrollEl.scrollTop += anchor.pointerInBodyCssY * (hourHeight / anchor.oldHeight - 1);
    }
  }, [hourHeight]);

  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();

      const {
        hourHeight: curHeight,
        visibleDays: curDays,
        onHourHeightChange: setHeight,
        onVisibleDaysChange: setDays,
      } = zoomStateRef.current;

      if (e.shiftKey) {
        const dominantDelta =
          Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        horizAccumRef.current += dominantDelta;
        if (Math.abs(horizAccumRef.current) >= 60) {
          const step = horizAccumRef.current > 0 ? 1 : -1;
          horizAccumRef.current = 0;
          const nextDays = clampVisibleDays(curDays + step);
          if (nextDays !== curDays) setDays(nextDays);
        }
        return;
      }

      const rawDelta =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 240 : e.deltaY;
      let nextHeight = clampHourHeight(curHeight * Math.exp(-rawDelta * 0.0015));
      if (nextHeight === curHeight && rawDelta !== 0) {
        nextHeight = clampHourHeight(curHeight + (rawDelta < 0 ? 1 : -1));
      }
      if (nextHeight === curHeight) return;

      const bodyEl = bodyRef.current;
      if (bodyEl) {
        const bodyRect = bodyEl.getBoundingClientRect();
        const scale = bodyRect.height / Math.max(1, bodyEl.offsetHeight);
        const pointerInBodyCssY = Math.max(
          0,
          Math.min(bodyEl.offsetHeight, (e.clientY - bodyRect.top) / Math.max(0.1, scale)),
        );
        zoomAnchorRef.current = { oldHeight: curHeight, pointerInBodyCssY };
      }
      setHeight(nextHeight);
    };

    scrollEl.addEventListener("wheel", onWheel, { passive: false });
    return () => scrollEl.removeEventListener("wheel", onWheel);
  }, []);

  const { bars: allDayBars, laneCount: allDayLanes } = useMemo(
    () => layoutAllDayBars(instances, renderDateKeys),
    [instances, renderDateKeys],
  );

  const segmentsByDate = useMemo(() => {
    const map = new Map<string, DayTimedSegment[]>();
    for (const key of renderDateKeys) map.set(key, []);
    for (const inst of instances) {
      if (inst.isAllDay) continue;
      for (const seg of splitInstanceByDays(inst, renderDateKeys, viewerTz)) {
        map.get(seg.dateKey)?.push(seg);
      }
    }
    const positioned = new Map<string, ReturnType<typeof layoutDaySegments>>();
    for (const [key, segs] of map.entries()) {
      positioned.set(key, layoutDaySegments(segs, MIN_EVENT_CARD_HEIGHT * 60 / hourHeight));
    }
    return positioned;
  }, [hourHeight, instances, renderDateKeys, viewerTz]);

  const getDragTimeRange = (current: DragState) => {
    switch (current.mode) {
      case "create": {
        const dateKey = renderDateKeys[current.col];
        if (!dateKey) return null;
        const { startMinute, endMinute } = getCreationMinuteRange(current.anchorStartMinute, current.anchorEndMinute, current.currentMinute);
        return { startMs: minuteToUtcMs(dateKey, startMinute, viewerTz), endMs: minuteToUtcMs(dateKey, endMinute, viewerTz) };
      }
      case "move":
      case "move-creation": {
        const original = current.mode === "move" ? current.instance : current.draft;
        const dateKey = renderDateKeys[current.previewCol];
        if (!dateKey) return null;
        const startMs = minuteToUtcMs(dateKey, current.previewStartMinute, viewerTz) - current.segmentOffsetMs;
        return { startMs, endMs: startMs + original.endMs - original.startMs };
      }
      case "resize-start":
        return { startMs: minuteToUtcMs(current.dateKey, current.previewStartMinute, viewerTz), endMs: current.instance.endMs };
      case "resize-creation-start":
        return { startMs: minuteToUtcMs(current.dateKey, current.previewStartMinute, viewerTz), endMs: current.draft.endMs };
      case "resize-end":
        return { startMs: current.instance.startMs, endMs: minuteToUtcMs(current.dateKey, current.previewEndMinute, viewerTz) };
      case "resize-creation-end":
        return { startMs: current.draft.startMs, endMs: minuteToUtcMs(current.dateKey, current.previewEndMinute, viewerTz) };
    }
  };
  const dragTimeRange = drag && (drag.mode === "create" || drag.active) ? getDragTimeRange(drag) : null;
  const creationDraft = drag ? creationAdjustDraft(drag) : null;
  const displayedCreation = creationDraft && dragTimeRange
    ? { ...creationDraft, ...dragTimeRange }
    : creationPreview;
  const creationSegments = displayedCreation
    ? splitInstanceByDays(displayedCreation, renderDateKeys, viewerTz)
    : [];
  const movedSegments = drag?.mode === "move" && dragTimeRange
    ? splitInstanceByDays({ isAllDay: false, ...dragTimeRange }, renderDateKeys, viewerTz)
    : [];
  const previewColor = creationPreview?.colorOverride ?? creationColor;
  const displayedCreationColor = eventStyle === "solid"
    ? adjustHexColor(previewColor, eventSaturation, eventLightness)
    : previewColor;

  const nowParts = useMemo(() => getZonedParts(nowMs, viewerTz), [nowMs, viewerTz]);
  const nowMinutes = nowParts.hour * 60 + nowParts.minute;
  const intlLocale = locale.startsWith("zh") ? "zh-CN" : "en-US";
  const weekdayFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(intlLocale, {
        timeZone: "UTC",
        weekday: visibleDays === 1 ? "long" : "short",
      }),
    [intlLocale, visibleDays === 1],
  );

  const renderDayCount = renderDateKeys.length;
  const pointerToSlot = useCallback((clientX: number, clientY: number) => {
    const el = gridColsRef.current;
    if (!el) return { col: 0, minute: 540 };
    const rect = el.getBoundingClientRect();
    const colFloat = ((clientX - rect.left) / Math.max(1, rect.width)) * renderDayCount;
    const col = Math.max(0, Math.min(renderDayCount - 1, Math.floor(colFloat)));
    const minuteFloat = ((clientY - rect.top) / Math.max(1, rect.height)) * 1440;
    return { col, minute: minuteFloat };
  }, [renderDayCount]);

  const pointerToAllDayCol = useCallback((clientX: number) => {
    const el = allDayTrackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const colFloat = ((clientX - rect.left) / Math.max(1, rect.width)) * renderDayCount;
    return Math.max(0, Math.min(renderDayCount - 1, Math.floor(colFloat)));
  }, [renderDayCount]);

  const getAllDayDragDates = (state: AllDayDragState): { startDate: string; endDate: string } | null => {
    const origStart = state.instance.startDate;
    const origEnd = state.instance.endDate;
    if (!origStart || !origEnd) return null;
    return resolveAllDayDragDates({
      mode: state.mode,
      origStartDate: origStart,
      origEndDate: origEnd,
      downCol: state.downCol,
      previewCol: state.previewCol,
      renderDateKeys,
    });
  };

  const allDayDragDates = allDayDrag?.active ? getAllDayDragDates(allDayDrag) : null;

  const updateAllDayDrag = useCallback((previous: AllDayDragState, clientX: number, clientY: number): AllDayDragState => {
    const col = pointerToAllDayCol(clientX);
    const threshold = previous.mode === "move-allday" ? Math.hypot(clientX - previous.downX, clientY - previous.downY) : Math.abs(clientX - previous.downX);
    const active = previous.active || threshold > 4 || col !== previous.downCol;
    return {
      ...previous,
      previewCol: col,
      active,
    };
  }, [pointerToAllDayCol]);

  const handleAllDayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (allDayDrag?.pointerId !== e.pointerId) return;
    setAllDayDrag((previous) => previous && updateAllDayDrag(previous, e.clientX, e.clientY));
  };

  const finishAllDayDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (allDayDrag?.pointerId !== e.pointerId) return;
    if (allDayTrackRef.current?.hasPointerCapture(e.pointerId)) {
      allDayTrackRef.current.releasePointerCapture(e.pointerId);
    }
    const current = updateAllDayDrag(allDayDrag, e.clientX, e.clientY);
    setAllDayDrag(null);
    if (e.type === "pointercancel") return;
    if (!current.active) {
      if (current.mode === "move-allday") {
        onOpenEvent(current.instance, current.anchorRect);
      } else {
        onOpenEvent(current.instance);
      }
      return;
    }
    const nextDates = getAllDayDragDates(current);
    if (
      nextDates &&
      (nextDates.startDate !== current.instance.startDate || nextDates.endDate !== current.instance.endDate)
    ) {
      onMoveOrResizeAllDay?.(current.instance, nextDates.startDate, nextDates.endDate);
    }
  };

  const handleGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !gridColsRef.current) return;
    if (isQuickPopoverOpen) return;
    if (!gridColsRef.current.contains(e.target as Node)) return;
    if ((e.target as HTMLElement).closest(".cal-event")) return;
    const { col, minute } = pointerToSlot(e.clientX, e.clientY);
    const pointer = dragPointer(e);
    const snappedAnchor = Math.min(1440 - pointer.step, snapCalendarMinute(minute, "floor", pointer.step));
    const anchorEndMinute = snappedAnchor + pointer.step;
    gridColsRef.current.setPointerCapture(e.pointerId);
    setDrag({
      ...pointer,
      mode: "create",
      pointerId: e.pointerId,
      col,
      anchorStartMinute: snappedAnchor,
      anchorEndMinute,
      currentMinute: anchorEndMinute,
    });
  };

  const updateDrag = useCallback((previous: DragState, pointer: DragPointer): DragState => {
    const drag = { ...previous, ...pointer };
    const { clientX, clientY, step } = drag;
    const { col, minute } = pointerToSlot(clientX, clientY);
    if (drag.mode === "create") {
      return {
        ...drag,
        currentMinute: snapCalendarMinute(minute, minute >= drag.anchorStartMinute ? "ceil" : "floor", step),
      };
    }
    if (drag.mode === "move" || drag.mode === "move-creation") {
      const dist = Math.hypot(clientX - drag.downX, clientY - drag.downY);
      const active = drag.active || dist > (step === 1 ? 0.5 : 4);
      const rawStart = minute - drag.offsetMinutes;
      const snappedStart = Math.min(1440 - step, snapCalendarMinute(rawStart, "round", step));
      return {
        ...drag,
        active,
        previewCol: col,
        previewStartMinute: snappedStart,
      };
    }
    const active = drag.active || Math.abs(clientY - drag.downY) > (step === 1 ? 0.5 : 1);
    const boundaryMinute = minute - drag.offsetMinutes;
    if (drag.mode === "resize-end" || drag.mode === "resize-creation-end") {
      const minimumEnd = snapCalendarMinute(drag.startMinute + 1, "ceil", step);
      const nextEnd = Math.max(minimumEnd, snapCalendarMinute(boundaryMinute, "ceil", step));
      return { ...drag, active, previewEndMinute: nextEnd };
    }
    const maximumStart = snapCalendarMinute(drag.endMinute - 1, "floor", step);
    const nextStart = Math.min(maximumStart, snapCalendarMinute(boundaryMinute, "floor", step));
    return { ...drag, active, previewStartMinute: nextStart };
  }, [pointerToSlot]);

  const dragging = drag !== null;
  useLayoutEffect(() => {
    if (!dragging) return;
    const onModifier = (event: KeyboardEvent) => {
      if (event.key !== "Control" && event.key !== "Shift") return;
      const step = calendarDragStep(event);
      setDrag((previous) => previous && step !== previous.step
        ? updateDrag(previous, { clientX: previous.clientX, clientY: previous.clientY, step })
        : previous);
    };
    window.addEventListener("keydown", onModifier);
    window.addEventListener("keyup", onModifier);
    return () => {
      window.removeEventListener("keydown", onModifier);
      window.removeEventListener("keyup", onModifier);
    };
  }, [dragging, updateDrag]);

  const handleGridPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag?.pointerId !== e.pointerId) return;
    const pointer = dragPointer(e);
    setDrag((previous) => previous && updateDrag(previous, pointer));
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag?.pointerId !== e.pointerId) return;
    if (gridColsRef.current?.hasPointerCapture(e.pointerId)) {
      gridColsRef.current.releasePointerCapture(e.pointerId);
    }
    setDrag(null);
    if (e.type === "pointercancel") return;
    const current = updateDrag(drag, dragPointer(e));

    if (current.mode !== "create" && !current.active) {
      if (current.mode === "move") onOpenEvent(current.instance, current.anchorRect);
      else if (current.mode === "resize-start" || current.mode === "resize-end") onOpenEvent(current.instance);
      return;
    }
    const range = getDragTimeRange(current);
    if (!range || range.endMs <= range.startMs) return;
    const { startMs, endMs } = range;

    if (current.mode === "create") {
      const dateKey = renderDateKeys[current.col];
      const ghost = dragGhostRef.current;
      if (!dateKey || !ghost) return;
      onCreateRange({
        isAllDay: false,
        startMs,
        endMs,
        startDate: dateKey,
        endDate: addDaysToDateKey(dateKey, 1),
      }, toAnchorRect(ghost));
      return;
    }

    if (
      current.mode === "move-creation" ||
      current.mode === "resize-creation-start" ||
      current.mode === "resize-creation-end"
    ) {
      const ghost = dragGhostRef.current;
      if (ghost) onMoveCreation?.(startMs, endMs, toAnchorRect(ghost));
      return;
    }

    if (startMs !== current.instance.startMs || endMs !== current.instance.endMs) {
      onMoveOrResize(current.instance, startMs, endMs);
    }
  };

  const allDayHeight = Math.max(ALL_DAY_ROW_HEIGHT, (allDayLanes + (creationPreview?.isAllDay ? 1 : 0)) * ALL_DAY_ROW_HEIGHT + 6);

  const renderEventContextMenu = (instance: ExpandedEventInstance, triggerNode: ReactNode) => {
    const origColor = instance.calendar.color;
    const activeColor = instance.event.colorOverride ?? origColor;
    const hasCustomColor =
      Boolean(instance.event.colorOverride) &&
      instance.event.colorOverride!.toLowerCase() !== origColor.toLowerCase();
    const readOnly = instance.calendar.readOnly;

    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>{triggerNode}</ContextMenuTrigger>
        <ContextMenuContent
          className="cal-event-context-menu"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {!readOnly && (
            <>
              <ContextMenuLabel className="ui-context-label">{t("Color")}</ContextMenuLabel>
              <div className="cal-event-color-grid" role="group" aria-label={t("Color")}>
                {EVENT_COLORS.map((c) => {
                  const isActive = activeColor.toLowerCase() === c.hex.toLowerCase();
                  const isCalendarDefault = c.hex.toLowerCase() === origColor.toLowerCase();
                  const swatchBg =
                    eventStyle === "solid"
                      ? adjustHexColor(c.hex, eventSaturation, eventLightness)
                      : c.hex;
                  return (
                    <ContextMenuItem
                      key={c.hex}
                      aria-label={c.name}
                      title={c.name}
                      data-active={isActive ? "true" : undefined}
                      style={{
                        backgroundColor: swatchBg,
                        color: getContrastTextColor(swatchBg),
                      }}
                      onSelect={() => onChangeEventColor(instance, isCalendarDefault ? null : c.hex)}
                    >
                      {isActive && <Check size={11} strokeWidth={3} />}
                    </ContextMenuItem>
                  );
                })}
              </div>
              {hasCustomColor && (
                <ContextMenuItem onSelect={() => onChangeEventColor(instance, null)}>
                  <RotateCcw size={13} className="cal-ctx-icon" />
                  <span>{t("Reset to calendar color")}</span>
                </ContextMenuItem>
              )}
              <ContextMenuSeparator className="ui-context-separator" />
            </>
          )}
          <ContextMenuItem onSelect={() => onOpenEvent(instance)}>
            <Pencil size={13} className="cal-ctx-icon" />
            <span>{t("Edit event")}</span>
          </ContextMenuItem>
          {!readOnly && onToggleStrike && (
            <ContextMenuItem onSelect={() => onToggleStrike(instance)}>
              <Strikethrough size={13} className="cal-ctx-icon" />
              <span>{t(parseEventTitle(instance.event.title).struck ? "Remove strikethrough" : "Strike through")}</span>
            </ContextMenuItem>
          )}
          {!readOnly && (
            <ContextMenuItem onSelect={() => onDeleteEvent(instance)}>
              <Trash2 size={13} className="cal-ctx-icon" />
              <span>{t("Delete")}</span>
            </ContextMenuItem>
          )}
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  const endPan = (pointerId?: number, clientX?: number) => {
    const active = panRef.current;
    if (!active) return;
    if (pointerId !== undefined && active.pointerId !== pointerId) return;
    if (clientX !== undefined) active.lastClientX = clientX;
    if (scrollRef.current?.hasPointerCapture(active.pointerId)) {
      scrollRef.current.releasePointerCapture(active.pointerId);
    }
    panRef.current = null;
    setIsPanning(false);

    const dx = active.lastClientX - active.lastStepClientX;
    const halfCol = active.colWidthViewport * 0.5;
    const snapSteps = dx >= halfCol ? 1 : dx <= -halfCol ? -1 : 0;

    if (snapSteps !== 0) {
      pendingPanXRef.current = (dx - snapSteps * active.colWidthViewport) / active.scale;
      pendingSettleRef.current = true;
      onPanDays(-snapSteps);
    } else if (pendingPanXRef.current !== null) {
      pendingSettleRef.current = true;
    } else if (Math.abs(dx) >= 1) {
      triggerPanSettleToZero();
    } else {
      scrollRef.current?.style.setProperty("--cal-pan-x", "0px");
    }
  };

  return (
    <div
      className={`cal-grid-shell${allDayDrag?.active && allDayDrag.mode !== "move-allday" ? " is-resizing-allday" : ""}`}
      data-event-style={eventStyle}
    >
      <div
        ref={scrollRef}
        onScroll={(e) => onScrollPositionChange?.(e.currentTarget.scrollTop / hourHeight * 60)}
        data-multiple-days={visibleDays > 1 || undefined}
        className={`cal-scroll-area${isPanning ? " is-panning" : ""}${isPanSettling ? " is-pan-settling" : ""}${drag?.mode === "create" || drag?.mode === "move-creation" ? " is-creating" : drag ? " is-adjusting-event" : ""}`}
        style={
          {
            ["--cal-total-cols" as string]: renderDateKeys.length,
            ["--cal-visible-cols" as string]: Math.max(1, visibleDateKeys.length),
          } as React.CSSProperties
        }
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onPointerDownCapture={(e) => {
          if (e.button !== 1 || !scrollRef.current) return;
          e.preventDefault();
          e.stopPropagation();
          clearPanSettle();
          setIsPanSettling(false);
          pendingPanXRef.current = null;
          pendingSettleRef.current = false;

          const scrollEl = scrollRef.current;
          const scrollRect = scrollEl.getBoundingClientRect();
          const scale = scrollRect.height / Math.max(1, scrollEl.offsetHeight);
          const colsWidth =
            gridColsRef.current?.getBoundingClientRect().width ?? scrollRect.width;
          const colWidthViewport = Math.max(
            48,
            colsWidth / Math.max(1, renderDateKeys.length),
          );
          scrollEl.setPointerCapture(e.pointerId);
          scrollEl.style.setProperty("--cal-pan-x", "0px");
          panRef.current = {
            pointerId: e.pointerId,
            startClientY: e.clientY,
            startScrollTop: scrollEl.scrollTop,
            scale: Math.max(0.1, scale),
            lastStepClientX: e.clientX,
            lastClientX: e.clientX,
            colWidthViewport,
          };
          setIsPanning(true);
        }}
        onPointerMove={(e) => {
          const pan = panRef.current;
          const scrollEl = scrollRef.current;
          if (!pan || !scrollEl || pan.pointerId !== e.pointerId) return;
          pan.lastClientX = e.clientX;
          scrollEl.scrollTop = pan.startScrollTop - (e.clientY - pan.startClientY) / pan.scale;

          const dx = e.clientX - pan.lastStepClientX;
          if (Math.abs(dx) >= pan.colWidthViewport) {
            const steps = Math.trunc(dx / pan.colWidthViewport);
            if (steps !== 0) {
              pan.lastStepClientX += steps * pan.colWidthViewport;
              pendingPanXRef.current = (e.clientX - pan.lastStepClientX) / pan.scale;
              onPanDays(-steps);
              return;
            }
          }
          const panX = dx / pan.scale;
          if (pendingPanXRef.current !== null) {
            pendingPanXRef.current = panX;
          } else {
            scrollEl.style.setProperty("--cal-pan-x", `${panX.toFixed(1)}px`);
          }
        }}
        onPointerUp={(e) => endPan(e.pointerId, e.clientX)}
        onPointerCancel={(e) => endPan(e.pointerId, e.clientX)}
        onLostPointerCapture={() => endPan()}
      >
        <div className="cal-sticky-top">
          <div
            className="cal-day-headers"
            style={{ gridTemplateColumns: `54px minmax(0, 1fr)` }}
          >
            <div className="cal-gutter-head" title={viewerTz}>
              {timeZoneControl}
            </div>
            <div className="cal-pan-viewport">
              <div
                className="cal-pan-track cal-day-headers-track"
                style={{ gridTemplateColumns: `repeat(${renderDateKeys.length}, minmax(0, 1fr))` }}
              >
                {renderDateKeys.map((dateKey) => {
                  const p = parseDateKey(dateKey);
                  const dt = new Date(Date.UTC(p.year, p.month - 1, p.day, 12));
                  const weekday = weekdayFormatter.format(dt);
                  const isToday = dateKey === todayKey;
                  return (
                    <button
                      key={dateKey}
                      type="button"
                      className={`cal-day-head${isToday ? " is-today" : ""}`}
                      onClick={() => onSelectDateKey(dateKey)}
                    >
                      <span className="cal-day-label">
                        <span className="cal-day-weekday">{weekday}</span>
                        <span className="cal-day-num">{p.day}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div
            className="cal-allday-row"
            style={{ gridTemplateColumns: `54px minmax(0, 1fr)` }}
          >
            <div className="cal-allday-gutter">{t("All-day")}</div>
            <div className="cal-pan-viewport">
              <div
                ref={allDayTrackRef}
                className="cal-pan-track cal-allday-track"
                style={{ height: `${allDayHeight}px` }}
                onPointerMove={handleAllDayPointerMove}
                onPointerUp={finishAllDayDrag}
                onPointerCancel={finishAllDayDrag}
                onLostPointerCapture={(e) => {
                  setAllDayDrag((current) => current?.pointerId === e.pointerId ? null : current);
                }}
              >
                <div
                  className="cal-allday-cells"
                  style={{ gridTemplateColumns: `repeat(${renderDateKeys.length}, minmax(0, 1fr))` }}
                >
                  {renderDateKeys.map((dateKey) => (
                    <div
                      key={dateKey}
                      className="cal-allday-cell"
                      onClick={(e) => {
                        if (e.target !== e.currentTarget) return;
                        const nextDay = addDaysToDateKey(dateKey, 1);
                        onCreateRange({
                          isAllDay: true,
                          startMs: Date.parse(`${dateKey}T00:00:00Z`) - 14 * 3_600_000,
                          endMs: Date.parse(`${nextDay}T00:00:00Z`) + 14 * 3_600_000,
                          startDate: dateKey,
                          endDate: nextDay,
                        }, toAnchorRect(e.currentTarget));
                      }}
                    />
                  ))}
                </div>
                {creationPreview?.isAllDay && renderDateKeys.map((key, col) => (
                  key >= creationPreview.startDate! && key < creationPreview.endDate! && (
                    <div
                      key={`creation-${key}`}
                      className="cal-allday-bar cal-drag-ghost"
                      style={{
                        left: `calc(${col / renderDateKeys.length * 100}% + 2px)`,
                        width: `calc(${100 / renderDateKeys.length}% - 4px - clamp(4px, ${(4 / renderDateKeys.length).toFixed(4)}%, 10px))`,
                        top: `${3 + allDayLanes * ALL_DAY_ROW_HEIGHT}px`,
                        height: `${ALL_DAY_ROW_HEIGHT - 4}px`,
                        ["--ev-color" as string]: displayedCreationColor,
                        ["--ev-fg" as string]: eventStyle === "solid" ? getContrastTextColor(displayedCreationColor) : undefined,
                      }}
                    >
                      <span className="cal-allday-title">{text(creationPreview.title === "(Untitled)" ? t("New event") : creationPreview.title)}</span>
                    </div>
                  )
                ))}
                {allDayBars.map((bar) => {
                  const taskMeta = bar.instance.taskMeta;
                  const readOnly = bar.instance.calendar.readOnly;
                  const allDayResizable = !readOnly && !taskMeta && Boolean(onMoveOrResizeAllDay);
                  const canMoveAllDay = !readOnly && Boolean(onMoveOrResizeAllDay);
                  const isDragged =
                    Boolean(allDayDrag?.active) &&
                    allDayDrag?.instance.instanceKey === bar.instance.instanceKey;
                  const parsedTitle = taskMeta
                    ? { displayTitle: bar.instance.event.title, struck: false }
                    : parseEventTitle(bar.instance.event.title);
                  const origColor = bar.instance.calendar.color;
                  const customColor = bar.instance.event.colorOverride;
                  const hasCustomColor =
                    Boolean(customColor) && customColor!.toLowerCase() !== origColor.toLowerCase();
                  const rawColor = customColor ?? origColor;
                  const color =
                    eventStyle === "solid" && !taskMeta
                      ? adjustHexColor(rawColor, eventSaturation, eventLightness)
                      : rawColor;
                  const origDisplayColor =
                    eventStyle === "solid" && !taskMeta
                      ? adjustHexColor(origColor, eventSaturation, eventLightness)
                      : origColor;
                  const leftPct = (bar.startCol / renderDateKeys.length) * 100;
                  const widthPct = (bar.spanCols / renderDateKeys.length) * 100;
                  const colRightGap = `clamp(4px, ${(4 / renderDateKeys.length).toFixed(4)}%, 10px)`;
                  const barWidth = bar.continuesAfter
                    ? `calc(${widthPct}% - 4px)`
                    : `calc(${widthPct}% - 4px - ${colRightGap})`;
                  const barNode = (
                    <div
                      role="button"
                      tabIndex={0}
                      className={`cal-allday-bar${hasCustomColor ? " has-custom-color" : ""}${isDragged ? " is-dragging" : ""}${bar.instance.event.syncStatus === "conflict" ? " is-conflict" : ""}${taskMeta ? " is-task" : ""}${taskMeta?.completed ? " is-task-completed" : ""}${parsedTitle.struck ? " is-struck" : ""}`}
                      style={{
                        left: `calc(${leftPct}% + 2px)`,
                        width: barWidth,
                        top: `${3 + bar.lane * ALL_DAY_ROW_HEIGHT}px`,
                        height: `${ALL_DAY_ROW_HEIGHT - 4}px`,
                        ["--ev-color" as string]: color,
                        ["--ev-orig-color" as string]: origDisplayColor,
                        ["--ev-fg" as string]:
                          eventStyle === "solid" ? getContrastTextColor(color) : undefined,
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onOpenEvent(bar.instance, toAnchorRect(e.currentTarget));
                        }
                      }}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        const anchorRect = toAnchorRect(e.currentTarget);
                        if (!canMoveAllDay) {
                          onOpenEvent(bar.instance, anchorRect);
                          return;
                        }
                        const col = pointerToAllDayCol(e.clientX);
                        allDayTrackRef.current?.setPointerCapture(e.pointerId);
                        setAllDayDrag({
                          mode: "move-allday",
                          pointerId: e.pointerId,
                          instance: bar.instance,
                          anchorRect,
                          lane: bar.lane,
                          downX: e.clientX,
                          downY: e.clientY,
                          downCol: col,
                          previewCol: col,
                          active: false,
                        });
                      }}
                    >
                      {allDayResizable && !bar.continuesBefore && (
                        <div
                          className="cal-allday-resize-handle left"
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            e.stopPropagation();
                            const anchorRect = toAnchorRect(e.currentTarget.parentElement!);
                            const col = pointerToAllDayCol(e.clientX);
                            allDayTrackRef.current?.setPointerCapture(e.pointerId);
                            setAllDayDrag({
                              mode: "resize-allday-start",
                              pointerId: e.pointerId,
                              instance: bar.instance,
                              anchorRect,
                              lane: bar.lane,
                              downX: e.clientX,
                              downY: e.clientY,
                              downCol: col,
                              previewCol: col,
                              active: false,
                            });
                          }}
                        />
                      )}
                      {bar.continuesBefore && <span className="cal-bar-cont">‹</span>}
                      {taskMeta && (
                        <button
                          type="button"
                          className={`cal-task-check-circle${taskMeta.completed ? " is-checked" : ""}`}
                          aria-label={taskMeta.completed ? t("Mark incomplete") : t("Mark completed")}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleTask?.(taskMeta.taskId, !taskMeta.completed);
                          }}
                        >
                          {taskMeta.completed && <CircleCheckBig size={12} strokeWidth={2.1} />}
                        </button>
                      )}
                      <span className="cal-allday-title">{text(parsedTitle.displayTitle)}</span>
                      {bar.instance.isRecurringInstance && <Repeat size={10} className="cal-ev-rec" />}
                      {bar.continuesAfter && <span className="cal-bar-cont">›</span>}
                      {allDayResizable && !bar.continuesAfter && (
                        <div
                          className="cal-allday-resize-handle right"
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            e.stopPropagation();
                            const anchorRect = toAnchorRect(e.currentTarget.parentElement!);
                            const col = pointerToAllDayCol(e.clientX);
                            allDayTrackRef.current?.setPointerCapture(e.pointerId);
                            setAllDayDrag({
                              mode: "resize-allday-end",
                              pointerId: e.pointerId,
                              instance: bar.instance,
                              anchorRect,
                              lane: bar.lane,
                              downX: e.clientX,
                              downY: e.clientY,
                              downCol: col,
                              previewCol: col,
                              active: false,
                            });
                          }}
                        />
                      )}
                    </div>
                  );
                  return (
                    <Fragment key={`${bar.instance.instanceKey}-${bar.startCol}`}>
                      {taskMeta ? barNode : renderEventContextMenu(bar.instance, barNode)}
                    </Fragment>
                  );
                })}
                {allDayDrag?.active && allDayDragDates && (() => {
                  const firstKey = renderDateKeys[0];
                  const lastKey = renderDateKeys[renderDateKeys.length - 1];
                  if (!firstKey || !lastKey) return null;
                  const afterLastKey = addDaysToDateKey(lastKey, 1);
                  if (allDayDragDates.endDate <= firstKey || allDayDragDates.startDate >= afterLastKey) return null;
                  const clampedStart = allDayDragDates.startDate < firstKey ? firstKey : allDayDragDates.startDate;
                  const clampedEnd = allDayDragDates.endDate > afterLastKey ? afterLastKey : allDayDragDates.endDate;
                  const startCol = Math.max(0, diffDateKeys(clampedStart, firstKey));
                  const endCol = Math.min(renderDateKeys.length, diffDateKeys(clampedEnd, firstKey));
                  if (endCol <= startCol) return null;
                  const spanCols = endCol - startCol;
                  const continuesAfter = allDayDragDates.endDate > afterLastKey;
                  const continuesBefore = allDayDragDates.startDate < firstKey;
                  const leftPct = (startCol / renderDateKeys.length) * 100;
                  const widthPct = (spanCols / renderDateKeys.length) * 100;
                  const colRightGap = `clamp(4px, ${(4 / renderDateKeys.length).toFixed(4)}%, 10px)`;
                  const ghostWidth = continuesAfter
                    ? `calc(${widthPct}% - 4px)`
                    : `calc(${widthPct}% - 4px - ${colRightGap})`;
                  const taskMeta = allDayDrag.instance.taskMeta;
                  const rawColor = allDayDrag.instance.event.colorOverride ?? allDayDrag.instance.calendar.color;
                  const ghostColor =
                    eventStyle === "solid" && !taskMeta
                      ? adjustHexColor(rawColor, eventSaturation, eventLightness)
                      : rawColor;
                  const parsedTitle = taskMeta
                    ? { displayTitle: allDayDrag.instance.event.title, struck: false }
                    : parseEventTitle(allDayDrag.instance.event.title);
                  return (
                    <div
                      ref={allDayGhostRef}
                      className={`cal-allday-bar cal-drag-ghost${taskMeta ? " is-task" : ""}${taskMeta?.completed ? " is-task-completed" : ""}${parsedTitle.struck ? " is-struck" : ""}`}
                      style={{
                        left: `calc(${leftPct}% + 2px)`,
                        width: ghostWidth,
                        top: `${3 + allDayDrag.lane * ALL_DAY_ROW_HEIGHT}px`,
                        height: `${ALL_DAY_ROW_HEIGHT - 4}px`,
                        ["--ev-color" as string]: ghostColor,
                        ["--ev-fg" as string]:
                          eventStyle === "solid" ? getContrastTextColor(ghostColor) : undefined,
                      }}
                    >
                      {continuesBefore && <span className="cal-bar-cont">‹</span>}
                      <span className="cal-allday-title">{text(parsedTitle.displayTitle)}</span>
                      {continuesAfter && <span className="cal-bar-cont">›</span>}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>

        <div
          ref={bodyRef}
          className="cal-time-body"
          style={{
            height: `${totalHeight}px`,
            gridTemplateColumns: `54px minmax(0, 1fr)`,
          }}
        >
          <div className="cal-hours-gutter">
            {HOURS.map((hour) => (
              <div key={hour} className="cal-hour-label" style={{ height: `${hourHeight}px` }}>
                {hour > 0 && <span>{formatHourLabel(hour, use24Hour)}</span>}
              </div>
            ))}
          </div>

          <div className="cal-pan-viewport">
            <div
              ref={gridColsRef}
              className="cal-pan-track cal-columns"
              style={{ gridTemplateColumns: `repeat(${renderDateKeys.length}, minmax(0, 1fr))` }}
              onPointerDown={handleGridPointerDown}
              onPointerMove={handleGridPointerMove}
              onPointerUp={finishDrag}
              onPointerCancel={finishDrag}
              onLostPointerCapture={(e) => {
                setDrag((current) => current?.pointerId === e.pointerId ? null : current);
              }}
            >
              <div className="cal-hour-lines" aria-hidden="true">
                {HOURS.map((hour) => (
                  <div key={hour} className="cal-hour-band" style={{ height: `${hourHeight}px` }}>
                    <div className="cal-halfhour-line" />
                  </div>
                ))}
              </div>

              {renderDateKeys.map((dateKey, colIdx) => {
              const segments = segmentsByDate.get(dateKey) ?? [];
              const isToday = dateKey === todayKey;

              return (
                <div key={dateKey} className={`cal-day-col${isToday ? " is-today" : ""}`}>
                  {segments.map((seg) => {
                    const origColor = seg.instance.calendar.color;
                    const customColor = seg.instance.event.colorOverride;
                    const hasCustomColor =
                      Boolean(customColor) && customColor!.toLowerCase() !== origColor.toLowerCase();
                    const rawColor = customColor ?? origColor;
                    const taskMeta = seg.instance.taskMeta;
                    const parsedTitle = taskMeta
                      ? { displayTitle: seg.instance.event.title, struck: false }
                      : parseEventTitle(seg.instance.event.title);
                    const parsedDesc = taskMeta
                      ? { tags: [] as string[], props: [] as { key: string; value: string }[] }
                      : parseEventDescription(seg.instance.event.description);
                    const color =
                      eventStyle === "solid" && !taskMeta
                        ? adjustHexColor(rawColor, eventSaturation, eventLightness)
                        : rawColor;
                    const origDisplayColor =
                      eventStyle === "solid" && !taskMeta
                        ? adjustHexColor(origColor, eventSaturation, eventLightness)
                        : origColor;
                    const readOnly = seg.instance.calendar.readOnly;
                    const resizable = !readOnly;
                    const topPct = (seg.startMinute / 1440) * 100;
                    const heightPct = ((seg.endMinute - seg.startMinute) / 1440) * 100;
                    const durationMins = seg.endMinute - seg.startMinute;
                    const { segHeightPx, isCompact, isTiny, isTall, showTwoLineTime } =
                      getEventCardLayoutFlags(durationMins, hourHeight);
                    const showInlineStart = !showTwoLineTime && seg.isStartSegment;
                    const showTagsRow =
                      !taskMeta &&
                      seg.isStartSegment &&
                      showTwoLineTime &&
                      segHeightPx >= (seg.instance.event.location ? 68 : 50) &&
                      (parsedDesc.tags.length > 0 || parsedDesc.props.length > 0);
                    const isOverlapping = seg.totalCols > 1;
                    const isDragged =
                      !!drag &&
                      drag.mode !== "create" &&
                      drag.mode !== "move-creation" &&
                      drag.mode !== "resize-creation-start" &&
                      drag.mode !== "resize-creation-end" &&
                      drag.active &&
                      drag.instance.instanceKey === seg.instance.instanceKey;

                    const eventNode = (
                          <div
                            role="button"
                            tabIndex={0}
                            className={`cal-event${hasCustomColor ? " has-custom-color" : ""}${isCompact ? " is-compact" : ""}${!showTwoLineTime ? " is-single-line" : ""}${isTiny ? " is-tiny" : ""}${isTall ? " is-tall" : ""}${isOverlapping ? " is-overlapping" : ""}${seg.isStartSegment ? "" : " cont-top"}${seg.isEndSegment ? "" : " cont-bottom"}${isDragged ? " is-dragging" : ""}${seg.instance.event.syncStatus === "pending" ? " is-pending" : ""}${seg.instance.event.syncStatus === "conflict" ? " is-conflict" : ""}${taskMeta ? " is-task" : ""}${taskMeta?.completed ? " is-task-completed" : ""}${parsedTitle.struck ? " is-struck" : ""}`}
                            style={{
                              top: `min(${topPct}%, 100% - ${MIN_EVENT_CARD_HEIGHT}px)`,
                              height: `max(${MIN_EVENT_CARD_HEIGHT}px, ${heightPct}%${eventStyle === "solid" && seg.isEndSegment ? " - 2px" : ""})`,
                              left: `calc(var(--cal-event-area-width) * ${seg.leftPct / 100} + 2px)`,
                              width: `calc(var(--cal-event-area-width) * ${seg.widthPct / 100} - 4px)`,
                              zIndex: 5 + seg.col,
                              ["--ev-color" as string]: color,
                              ["--ev-orig-color" as string]: origDisplayColor,
                              ["--ev-fg" as string]:
                                eventStyle === "solid" ? getContrastTextColor(color) : undefined,
                            }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onOpenEvent(seg.instance, toAnchorRect(e.currentTarget));
                          }
                        }}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.stopPropagation();
                          const anchorRect = toAnchorRect(e.currentTarget);
                          if (readOnly) {
                            onOpenEvent(seg.instance, anchorRect);
                            return;
                          }
                          const { minute } = pointerToSlot(e.clientX, e.clientY);
                          gridColsRef.current?.setPointerCapture(e.pointerId);
                          setDrag({
                            ...dragPointer(e),
                            mode: "move",
                            pointerId: e.pointerId,
                            instance: seg.instance,
                            anchorRect,
                            downX: e.clientX,
                            downY: e.clientY,
                            offsetMinutes: minute - seg.startMinute,
                            segmentOffsetMs: Math.max(0, localDayStartMs(dateKey, viewerTz) - seg.instance.startMs),
                            previewCol: colIdx,
                            previewStartMinute: Math.round(seg.startMinute),
                            active: false,
                          });
                        }}
                      >
                        {resizable && seg.isStartSegment && (
                          <div
                            className="cal-resize-handle top"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              const { minute } = pointerToSlot(e.clientX, e.clientY);
                              gridColsRef.current?.setPointerCapture(e.pointerId);
                              setDrag({
                                ...dragPointer(e),
                                mode: "resize-start",
                                pointerId: e.pointerId,
                                instance: seg.instance,
                                col: colIdx,
                                dateKey,
                                endMinute: Math.floor(seg.endMinute),
                                previewStartMinute: Math.round(seg.startMinute),
                                offsetMinutes: minute - seg.startMinute,
                                active: false,
                                downY: e.clientY,
                              });
                            }}
                          />
                        )}

                        <div className="cal-event-content">
                          <div className="cal-event-title-row">
                            {taskMeta && (
                              <button
                                type="button"
                                className={`cal-task-check-circle${taskMeta.completed ? " is-checked" : ""}`}
                                aria-label={taskMeta.completed ? t("Mark incomplete") : t("Mark completed")}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleTask?.(taskMeta.taskId, !taskMeta.completed);
                                }}
                              >
                                {taskMeta.completed && <CircleCheckBig size={12} strokeWidth={2.1} />}
                              </button>
                            )}
                            <span className="cal-event-title">{text(parsedTitle.displayTitle)}</span>
                            {showInlineStart && (
                              <span className="cal-event-inline-time">
                                {`, ${formatCompactStartTime(seg.instance.startMs, viewerTz, use24Hour)}`}
                              </span>
                            )}
                            {seg.instance.isRecurringInstance && (
                              <Repeat size={10} className="cal-ev-rec" />
                            )}
                            {seg.instance.event.syncStatus === "pending" && (
                              <span className="cal-ev-dot" title={t("Pending sync")} />
                            )}
                          </div>
                          {segHeightPx >= 32 && seg.isStartSegment && (
                            <div className="cal-event-time">
                              {formatTimeRange(seg.instance.startMs, seg.instance.endMs, viewerTz, use24Hour)}
                            </div>
                          )}
                          {segHeightPx >= 52 && seg.instance.event.location && (
                            <div className="cal-event-loc">{text(seg.instance.event.location)}</div>
                          )}
                          {showTagsRow && (
                            <div className="cal-ev-tags">
                              {parsedDesc.tags.slice(0, 3).map((tag) => (
                                <span key={`ev-t-${tag}`} className="cal-ev-tag">
                                  {text(tag)}
                                </span>
                              ))}
                              {parsedDesc.tags.length < 3 &&
                                parsedDesc.props.slice(0, 3 - parsedDesc.tags.length).map((p, idx) => (
                                  <span key={`ev-p-${p.key}-${idx}`} className="cal-ev-tag is-prop">
                                    {text(`${p.key}: ${p.value}`)}
                                  </span>
                                ))}
                            </div>
                          )}
                        </div>

                        {resizable && seg.isEndSegment && (
                          <div
                            className="cal-resize-handle bottom"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              const { minute } = pointerToSlot(e.clientX, e.clientY);
                              gridColsRef.current?.setPointerCapture(e.pointerId);
                              setDrag({
                                ...dragPointer(e),
                                mode: "resize-end",
                                pointerId: e.pointerId,
                                instance: seg.instance,
                                col: colIdx,
                                dateKey,
                                startMinute: Math.ceil(seg.startMinute),
                                previewEndMinute: Math.round(seg.endMinute),
                                offsetMinutes: minute - seg.endMinute,
                                active: false,
                                downY: e.clientY,
                              });
                            }}
                          />
                        )}
                      </div>
                    );

                    return (
                      <Fragment key={`${seg.instance.instanceKey}-${seg.dateKey}`}>
                        {taskMeta ? eventNode : renderEventContextMenu(seg.instance, eventNode)}
                      </Fragment>
                    );
                  })}

                  {drag?.mode === "create" && drag.col === colIdx && (
                    <DragGhost
                      anchorRef={dragGhostRef}
                      {...getCreationMinuteRange(drag.anchorStartMinute, drag.anchorEndMinute, drag.currentMinute)}
                      title={t("New event")}
                      color={
                        eventStyle === "solid"
                          ? adjustHexColor(creationColor, eventSaturation, eventLightness)
                          : creationColor
                      }
                      hourHeight={hourHeight}
                      eventStyle={eventStyle}
                      use24Hour={use24Hour}
                    />
                  )}

                  {creationSegments.filter((seg) => seg.dateKey === dateKey).map((seg) => (
                    <DragGhost
                      key={`creation-${dateKey}`}
                      anchorRef={
                        (drag?.mode === "move-creation" && drag.previewCol === colIdx) ||
                        ((drag?.mode === "resize-creation-start" || drag?.mode === "resize-creation-end") && drag.col === colIdx)
                          ? dragGhostRef
                          : undefined
                      }
                      onResizeStart={onMoveCreation && seg.isStartSegment ? (e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        const { minute } = pointerToSlot(e.clientX, e.clientY);
                        gridColsRef.current?.setPointerCapture(e.pointerId);
                        setDrag({
                          ...dragPointer(e),
                          mode: "resize-creation-start",
                          pointerId: e.pointerId,
                          draft: seg.instance,
                          col: colIdx,
                          dateKey,
                          endMinute: Math.floor(seg.endMinute),
                          previewStartMinute: Math.round(seg.startMinute),
                          offsetMinutes: minute - seg.startMinute,
                          active: false,
                          downY: e.clientY,
                        });
                      } : undefined}
                      onResizeEnd={onMoveCreation && seg.isEndSegment ? (e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        const { minute } = pointerToSlot(e.clientX, e.clientY);
                        gridColsRef.current?.setPointerCapture(e.pointerId);
                        setDrag({
                          ...dragPointer(e),
                          mode: "resize-creation-end",
                          pointerId: e.pointerId,
                          draft: seg.instance,
                          col: colIdx,
                          dateKey,
                          startMinute: Math.ceil(seg.startMinute),
                          previewEndMinute: Math.round(seg.endMinute),
                          offsetMinutes: minute - seg.endMinute,
                          active: false,
                          downY: e.clientY,
                        });
                      } : undefined}
                      onPointerDown={onMoveCreation ? (e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        e.preventDefault();
                        const { minute } = pointerToSlot(e.clientX, e.clientY);
                        gridColsRef.current!.setPointerCapture(e.pointerId);
                        setDrag({
                          ...dragPointer(e),
                          mode: "move-creation",
                          pointerId: e.pointerId,
                          draft: seg.instance,
                          downX: e.clientX,
                          downY: e.clientY,
                          offsetMinutes: minute - seg.startMinute,
                          segmentOffsetMs: Math.max(seg.instance.startMs, localDayStartMs(dateKey, viewerTz)) - seg.instance.startMs,
                          previewCol: colIdx,
                          previewStartMinute: seg.startMinute,
                          active: false,
                        });
                      } : undefined}
                      startMinute={seg.startMinute}
                      endMinute={seg.endMinute}
                      title={seg.instance.title === "(Untitled)" ? t("New event") : seg.instance.title}
                      color={displayedCreationColor}
                      hourHeight={hourHeight}
                      eventStyle={eventStyle}
                      use24Hour={use24Hour}
                    />
                  ))}

                  {drag?.mode === "move" && movedSegments.filter((seg) => seg.dateKey === dateKey).map((seg) => (
                    <DragGhost
                      key={`move-${dateKey}`}
                      anchorRef={drag.previewCol === colIdx ? dragGhostRef : undefined}
                      startMinute={seg.startMinute}
                      endMinute={seg.endMinute}
                      title={drag.instance.event.title}
                      color={
                        eventStyle === "solid"
                          ? adjustHexColor(
                              drag.instance.event.colorOverride ?? drag.instance.calendar.color,
                              eventSaturation,
                              eventLightness,
                            )
                          : drag.instance.event.colorOverride ?? drag.instance.calendar.color
                      }
                      hourHeight={hourHeight}
                      eventStyle={eventStyle}
                      use24Hour={use24Hour}
                    />
                  ))}

                  {drag?.mode === "resize-end" && drag.active && drag.col === colIdx && (
                    <DragGhost
                      anchorRef={dragGhostRef}
                      startMinute={drag.startMinute}
                      endMinute={drag.previewEndMinute}
                      title={drag.instance.event.title}
                      color={
                        eventStyle === "solid"
                          ? adjustHexColor(
                              drag.instance.event.colorOverride ?? drag.instance.calendar.color,
                              eventSaturation,
                              eventLightness,
                            )
                          : drag.instance.event.colorOverride ?? drag.instance.calendar.color
                      }
                      hourHeight={hourHeight}
                      eventStyle={eventStyle}
                      use24Hour={use24Hour}
                    />
                  )}

                  {drag?.mode === "resize-start" && drag.active && drag.col === colIdx && (
                    <DragGhost
                      anchorRef={dragGhostRef}
                      startMinute={drag.previewStartMinute}
                      endMinute={drag.endMinute}
                      title={drag.instance.event.title}
                      color={
                        eventStyle === "solid"
                          ? adjustHexColor(
                              drag.instance.event.colorOverride ?? drag.instance.calendar.color,
                              eventSaturation,
                              eventLightness,
                            )
                          : drag.instance.event.colorOverride ?? drag.instance.calendar.color
                      }
                      hourHeight={hourHeight}
                      eventStyle={eventStyle}
                      use24Hour={use24Hour}
                    />
                  )}

                  {isToday && (
                    <div
                      className="cal-now-line"
                      style={{ top: `${(nowMinutes / 1440) * 100}%` }}
                      aria-hidden="true"
                    />
                  )}
                </div>
              );
            })}
            </div>
          </div>
          {visibleDateKeys.includes(todayKey) && (
            <div
              className="cal-now-dot"
              style={{
                top: `${(nowMinutes / 1440) * 100}%`,
                left: `calc(54px + (100% - 54px) * ${visibleDateKeys.indexOf(todayKey) / visibleDays} + var(--cal-pan-x, 0px))`,
              }}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      {allDayDrag?.active && allDayDragDates && (
        <DragTimeReadout
          anchorRef={allDayGhostRef}
          scrollRef={scrollRef}
          time={(() => {
            const inclusiveEnd = addDaysToDateKey(allDayDragDates.endDate, -1);
            return allDayDragDates.startDate === inclusiveEnd
              ? allDayDragDates.startDate
              : `${allDayDragDates.startDate} – ${inclusiveEnd}`;
          })()}
          duration={t("{count} days", { count: Math.max(1, diffDateKeys(allDayDragDates.endDate, allDayDragDates.startDate)) })}
        />
      )}
      {drag && dragTimeRange && dragTimeRange.endMs > dragTimeRange.startMs && (
        <DragTimeReadout
          anchorRef={dragGhostRef}
          scrollRef={scrollRef}
          time={drag.mode === "resize-start" || drag.mode === "resize-creation-start" || drag.mode === "resize-end" || drag.mode === "resize-creation-end"
            ? formatTimeAt(drag.mode === "resize-start" || drag.mode === "resize-creation-start" ? dragTimeRange.startMs : dragTimeRange.endMs, viewerTz, use24Hour)
            : formatTimeRange(dragTimeRange.startMs, dragTimeRange.endMs, viewerTz, use24Hour)}
          duration={t("{count} min", { count: Math.ceil((dragTimeRange.endMs - dragTimeRange.startMs) / 60_000) })}
        />
      )}
    </div>
  );
}

function DragGhost({
  anchorRef,
  onPointerDown,
  onResizeStart,
  onResizeEnd,
  startMinute,
  endMinute,
  title,
  color,
  hourHeight,
  eventStyle,
  use24Hour,
}: {
  anchorRef?: Ref<HTMLDivElement>;
  onPointerDown?: PointerEventHandler<HTMLDivElement>;
  onResizeStart?: PointerEventHandler<HTMLDivElement>;
  onResizeEnd?: PointerEventHandler<HTMLDivElement>;
  startMinute: number;
  endMinute: number;
  title: string;
  color: string;
  hourHeight: number;
  eventStyle: EventCardStyle;
  use24Hour: boolean;
}) {
  const { text } = useCalendarPrivacy();
  const parsedTitle = parseEventTitle(title);
  const topPct = (startMinute / 1440) * 100;
  const heightPct = ((endMinute - startMinute) / 1440) * 100;
  const minHeight = onPointerDown ? MIN_EVENT_CARD_HEIGHT : 2;
  const { isCompact, isTiny, isTall, showTwoLineTime } = getEventCardLayoutFlags(
    endMinute - startMinute,
    hourHeight,
  );
  return (
    <div
      ref={anchorRef}
      className={`cal-event cal-drag-ghost${onPointerDown ? " cal-creation-preview" : ""}${isCompact ? " is-compact" : ""}${!showTwoLineTime ? " is-single-line" : ""}${isTiny ? " is-tiny" : ""}${isTall ? " is-tall" : ""}${parsedTitle.struck ? " is-struck" : ""}`}
      onPointerDown={onPointerDown}
      style={{
        top: `min(${topPct}%, 100% - ${minHeight}px)`,
        height: `max(${minHeight}px, ${heightPct}%${eventStyle === "solid" ? " - 2px" : ""})`,
        left: "2px",
        width: "calc(var(--cal-event-area-width) - 4px)",
        ["--ev-color" as string]: color,
        ["--ev-fg" as string]: eventStyle === "solid" ? getContrastTextColor(color) : undefined,
      }}
    >
      {onResizeStart && <div className="cal-resize-handle top" onPointerDown={onResizeStart} />}
      <div className="cal-event-content">
        <div className="cal-event-title-row">
          <span className="cal-event-title">{text(parsedTitle.displayTitle)}</span>
          {!showTwoLineTime && (
            <span className="cal-event-inline-time">
              {`, ${formatCompactMinute(startMinute, use24Hour)}`}
            </span>
          )}
        </div>
        {showTwoLineTime && (
          <div className="cal-event-time">
            {`${formatMinutesAsClock(startMinute, use24Hour)} – ${formatMinutesAsClock(endMinute, use24Hour)}`}
          </div>
        )}
      </div>
      {onResizeEnd && <div className="cal-resize-handle bottom" onPointerDown={onResizeEnd} />}
    </div>
  );
}
