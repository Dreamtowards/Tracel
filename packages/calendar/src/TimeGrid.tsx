import { useI18n } from "@tracel/timeline";
import { Repeat } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { layoutDaySegments } from "./layout";
import type { ExpandedEventInstance } from "./model";
import {
  addDaysToDateKey,
  clampHourHeight,
  clampVisibleDays,
  formatClock,
  formatHourLabel,
  formatMinutesAsClock,
  getTimeZoneShortOffset,
  getZonedParts,
  layoutAllDayBars,
  localDayEndMs,
  localDayStartMs,
  parseDateKey,
  splitInstanceByDays,
  zonedPartsToUtcMs,
  type DayTimedSegment,
} from "./time";

const ALL_DAY_ROW_HEIGHT = 24;
const HOURS = Array.from({ length: 24 }, (_, i) => i);

type DragState =
  | {
      mode: "create";
      pointerId: number;
      downX: number;
      downY: number;
      col: number;
      anchorMinute: number;
      currentMinute: number;
      moved: boolean;
    }
  | {
      mode: "move";
      pointerId: number;
      instance: ExpandedEventInstance;
      downX: number;
      downY: number;
      offsetMinutes: number;
      durationMinutes: number;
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
      origDayEndMs: number;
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
      origDayStartMs: number;
      active: boolean;
      downY: number;
    };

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
  const s = getZonedParts(startMs, tz);
  const e = getZonedParts(endMs, tz);
  return `${formatClock(s.hour, s.minute, use24Hour)} – ${formatClock(e.hour, e.minute, use24Hour)}`;
}

export function TimeGrid({
  visibleDays,
  hourHeight,
  use24Hour,
  onHourHeightChange,
  onVisibleDaysChange,
  onPanDays,
  visibleDateKeys,
  renderDateKeys,
  todayKey,
  viewerTz,
  instances,
  nowMs,
  onSelectDateKey,
  onOpenEvent,
  onCreateRange,
  onMoveOrResize,
}: {
  visibleDays: number;
  hourHeight: number;
  use24Hour: boolean;
  onHourHeightChange: (next: number) => void;
  onVisibleDaysChange: (next: number) => void;
  onPanDays: (deltaDays: number) => void;
  visibleDateKeys: readonly string[];
  renderDateKeys: readonly string[];
  todayKey: string;
  viewerTz: string;
  instances: readonly ExpandedEventInstance[];
  nowMs: number;
  onSelectDateKey: (dateKey: string) => void;
  onOpenEvent: (instance: ExpandedEventInstance) => void;
  onCreateRange: (draft: {
    isAllDay: boolean;
    startMs: number;
    endMs: number;
    startDate: string;
    endDate: string;
  }) => void;
  onMoveOrResize: (
    instance: ExpandedEventInstance,
    nextStartMs: number,
    nextEndMs: number,
  ) => void;
}) {
  const { t, locale } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const gridColsRef = useRef<HTMLDivElement>(null);
  const didAutoScrollRef = useRef(false);
  const [drag, setDrag] = useState<DragState | null>(null);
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
    setIsPanSettling(true);
    settleRafRef.current = window.requestAnimationFrame(() => {
      settleRafRef.current = window.requestAnimationFrame(() => {
        settleRafRef.current = null;
        scrollRef.current?.style.setProperty("--cal-pan-x", "0px");
        settleTimerRef.current = window.setTimeout(() => {
          setIsPanSettling(false);
          settleTimerRef.current = null;
        }, 180);
      });
    });
  };

  useEffect(() => () => clearPanSettle(), []);

  useLayoutEffect(() => {
    if (pendingPanXRef.current !== null && scrollRef.current) {
      const nextPanX = pendingPanXRef.current;
      pendingPanXRef.current = null;
      scrollRef.current.style.setProperty("--cal-pan-x", `${nextPanX.toFixed(1)}px`);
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

  useEffect(() => {
    if (didAutoScrollRef.current || !scrollRef.current) return;
    didAutoScrollRef.current = true;
    const nowParts = getZonedParts(Date.now(), viewerTz);
    const targetHour = nowParts.hour >= 7 && nowParts.hour <= 20 ? nowParts.hour - 1 : 8;
    scrollRef.current.scrollTop = Math.max(0, targetHour * hourHeight);
  }, [viewerTz, hourHeight]);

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
      positioned.set(key, layoutDaySegments(segs));
    }
    return positioned;
  }, [instances, renderDateKeys, viewerTz]);

  const tzOffsetLabel = useMemo(
    () => getTimeZoneShortOffset(viewerTz, new Date(nowMs)),
    [viewerTz, nowMs],
  );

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

  const pointerToSlot = (clientX: number, clientY: number) => {
    const el = gridColsRef.current;
    if (!el) return { col: 0, minute: 540 };
    const rect = el.getBoundingClientRect();
    const colFloat = ((clientX - rect.left) / Math.max(1, rect.width)) * renderDateKeys.length;
    const col = Math.max(0, Math.min(renderDateKeys.length - 1, Math.floor(colFloat)));
    const minuteFloat = ((clientY - rect.top) / Math.max(1, rect.height)) * 1440;
    const snapped = Math.max(0, Math.min(1440, Math.round(minuteFloat / 15) * 15));
    return { col, minute: snapped };
  };

  const handleGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !gridColsRef.current) return;
    if ((e.target as HTMLElement).closest(".cal-event")) return;
    const { col, minute } = pointerToSlot(e.clientX, e.clientY);
    const snappedAnchor = Math.min(1425, Math.floor(minute / 15) * 15);
    gridColsRef.current.setPointerCapture(e.pointerId);
    setDrag({
      mode: "create",
      pointerId: e.pointerId,
      downX: e.clientX,
      downY: e.clientY,
      col,
      anchorMinute: snappedAnchor,
      currentMinute: Math.min(1440, snappedAnchor + 60),
      moved: false,
    });
  };

  const handleGridPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const { col, minute } = pointerToSlot(e.clientX, e.clientY);
    if (drag.mode === "create") {
      const moved = drag.moved || Math.abs(e.clientY - drag.downY) > 4;
      setDrag({
        ...drag,
        moved,
        currentMinute: moved ? minute : Math.min(1440, drag.anchorMinute + 60),
      });
      return;
    }
    if (drag.mode === "move") {
      const dist = Math.hypot(e.clientX - drag.downX, e.clientY - drag.downY);
      const active = drag.active || dist > 4;
      const rawStart = minute - drag.offsetMinutes;
      const snappedStart = Math.max(0, Math.min(1425, Math.round(rawStart / 15) * 15));
      setDrag({
        ...drag,
        active,
        previewCol: col,
        previewStartMinute: snappedStart,
      });
      return;
    }
    if (drag.mode === "resize-end") {
      const active = drag.active || Math.abs(e.clientY - drag.downY) > 3;
      const nextEnd = Math.max(drag.startMinute + 15, Math.min(1440, minute));
      setDrag({ ...drag, active, previewEndMinute: nextEnd });
      return;
    }
    if (drag.mode === "resize-start") {
      const active = drag.active || Math.abs(e.clientY - drag.downY) > 3;
      const nextStart = Math.max(0, Math.min(drag.endMinute - 15, minute));
      setDrag({ ...drag, active, previewStartMinute: nextStart });
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    if (gridColsRef.current?.hasPointerCapture(e.pointerId)) {
      gridColsRef.current.releasePointerCapture(e.pointerId);
    }
    const current = drag;
    setDrag(null);

    if (current.mode === "create") {
      const dateKey = renderDateKeys[current.col];
      if (!dateKey) return;
      const startMin = current.moved
        ? Math.min(current.anchorMinute, current.currentMinute)
        : Math.min(1380, current.anchorMinute);
      const endMin = current.moved
        ? Math.max(startMin + 15, Math.max(current.anchorMinute, current.currentMinute))
        : Math.min(1440, startMin + 60);
      const startMs = minuteToUtcMs(dateKey, startMin, viewerTz);
      const endMs = minuteToUtcMs(dateKey, endMin, viewerTz);
      onCreateRange({
        isAllDay: false,
        startMs,
        endMs,
        startDate: dateKey,
        endDate: addDaysToDateKey(dateKey, 1),
      });
      return;
    }

    if (current.mode === "move") {
      if (!current.active) {
        onOpenEvent(current.instance);
        return;
      }
      const targetDateKey = renderDateKeys[current.previewCol];
      if (!targetDateKey) return;
      const nextStartMs = minuteToUtcMs(targetDateKey, current.previewStartMinute, viewerTz);
      const origDurationMs = Math.max(900_000, current.instance.endMs - current.instance.startMs);
      const nextEndMs = nextStartMs + origDurationMs;
      if (nextStartMs !== current.instance.startMs) {
        onMoveOrResize(current.instance, nextStartMs, nextEndMs);
      }
      return;
    }

    if (current.mode === "resize-end") {
      if (!current.active) {
        onOpenEvent(current.instance);
        return;
      }
      const nextEndMs = minuteToUtcMs(current.dateKey, current.previewEndMinute, viewerTz);
      if (nextEndMs > current.instance.startMs && nextEndMs !== current.instance.endMs) {
        onMoveOrResize(current.instance, current.instance.startMs, nextEndMs);
      }
      return;
    }

    if (current.mode === "resize-start") {
      if (!current.active) {
        onOpenEvent(current.instance);
        return;
      }
      const nextStartMs = minuteToUtcMs(current.dateKey, current.previewStartMinute, viewerTz);
      if (nextStartMs < current.instance.endMs && nextStartMs !== current.instance.startMs) {
        onMoveOrResize(current.instance, nextStartMs, current.instance.endMs);
      }
    }
  };

  const allDayHeight = Math.max(ALL_DAY_ROW_HEIGHT, allDayLanes * ALL_DAY_ROW_HEIGHT + 6);

  const endPan = (pointerId?: number) => {
    const active = panRef.current;
    if (!active) return;
    if (pointerId !== undefined && active.pointerId !== pointerId) return;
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
    <div className="cal-grid-shell">
      <div
        ref={scrollRef}
        className={`cal-scroll-area${isPanning ? " is-panning" : ""}${isPanSettling ? " is-pan-settling" : ""}`}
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
        onPointerUp={(e) => endPan(e.pointerId)}
        onPointerCancel={(e) => endPan(e.pointerId)}
        onLostPointerCapture={() => endPan()}
      >
        <div className="cal-sticky-top">
          <div
            className="cal-day-headers"
            style={{ gridTemplateColumns: `54px minmax(0, 1fr)` }}
          >
            <div className="cal-gutter-head" title={viewerTz}>
              {tzOffsetLabel}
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
                      <span className="cal-day-weekday">{weekday}</span>
                      <span className="cal-day-num">{p.day}</span>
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
                className="cal-pan-track cal-allday-track"
                style={{ height: `${allDayHeight}px` }}
              >
                <div
                  className="cal-allday-cells"
                  style={{ gridTemplateColumns: `repeat(${renderDateKeys.length}, minmax(0, 1fr))` }}
                >
                  {renderDateKeys.map((dateKey) => (
                    <div
                      key={dateKey}
                      className="cal-allday-cell"
                      onClick={() => {
                        const nextDay = addDaysToDateKey(dateKey, 1);
                        onCreateRange({
                          isAllDay: true,
                          startMs: Date.parse(`${dateKey}T00:00:00Z`) - 14 * 3_600_000,
                          endMs: Date.parse(`${nextDay}T00:00:00Z`) + 14 * 3_600_000,
                          startDate: dateKey,
                          endDate: nextDay,
                        });
                      }}
                    />
                  ))}
                </div>
                {allDayBars.map((bar) => {
                  const color = bar.instance.event.colorOverride ?? bar.instance.calendar.color;
                  const leftPct = (bar.startCol / renderDateKeys.length) * 100;
                  const widthPct = (bar.spanCols / renderDateKeys.length) * 100;
                  return (
                    <button
                      key={`${bar.instance.instanceKey}-${bar.startCol}`}
                      type="button"
                      className={`cal-allday-bar${bar.instance.event.syncStatus === "conflict" ? " is-conflict" : ""}`}
                      style={{
                        left: `calc(${leftPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                        top: `${3 + bar.lane * ALL_DAY_ROW_HEIGHT}px`,
                        height: `${ALL_DAY_ROW_HEIGHT - 4}px`,
                        ["--ev-color" as string]: color,
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenEvent(bar.instance);
                      }}
                    >
                      {bar.continuesBefore && <span className="cal-bar-cont">‹</span>}
                      <span className="cal-allday-title">{bar.instance.event.title}</span>
                      {bar.instance.isRecurringInstance && <Repeat size={10} className="cal-ev-rec" />}
                      {bar.continuesAfter && <span className="cal-bar-cont">›</span>}
                    </button>
                  );
                })}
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
                    const color = seg.instance.event.colorOverride ?? seg.instance.calendar.color;
                    const readOnly = seg.instance.calendar.readOnly;
                    const topPct = (seg.startMinute / 1440) * 100;
                    const heightPct = Math.max(1.04, ((seg.endMinute - seg.startMinute) / 1440) * 100);
                    const leftPct = (seg.col / seg.totalCols) * 100;
                    const widthPct = (1 / seg.totalCols) * 100;
                    const durationMins = seg.endMinute - seg.startMinute;
                    const segHeightPx = (durationMins / 60) * hourHeight;
                    const isDragged =
                      drag &&
                      drag.mode !== "create" &&
                      drag.active &&
                      drag.instance.instanceKey === seg.instance.instanceKey;

                    return (
                      <div
                        key={`${seg.instance.instanceKey}-${seg.dateKey}`}
                        role="button"
                        tabIndex={0}
                        className={`cal-event${seg.isStartSegment ? "" : " cont-top"}${seg.isEndSegment ? "" : " cont-bottom"}${isDragged ? " is-dragging" : ""}${seg.instance.event.syncStatus === "pending" ? " is-pending" : ""}${seg.instance.event.syncStatus === "conflict" ? " is-conflict" : ""}`}
                        style={{
                          top: `${topPct}%`,
                          height: `${heightPct}%`,
                          left: `calc(${leftPct}% + 2px)`,
                          width: `calc(${widthPct}% - 4px)`,
                          ["--ev-color" as string]: color,
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onOpenEvent(seg.instance);
                          }
                        }}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.stopPropagation();
                          if (readOnly) {
                            onOpenEvent(seg.instance);
                            return;
                          }
                          const { minute } = pointerToSlot(e.clientX, e.clientY);
                          gridColsRef.current?.setPointerCapture(e.pointerId);
                          setDrag({
                            mode: "move",
                            pointerId: e.pointerId,
                            instance: seg.instance,
                            downX: e.clientX,
                            downY: e.clientY,
                            offsetMinutes: Math.max(0, minute - seg.startMinute),
                            durationMinutes: Math.max(15, seg.endMinute - seg.startMinute),
                            previewCol: colIdx,
                            previewStartMinute: Math.round(seg.startMinute / 15) * 15,
                            active: false,
                          });
                        }}
                      >
                        {!readOnly && seg.isStartSegment && (
                          <div
                            className="cal-resize-handle top"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              gridColsRef.current?.setPointerCapture(e.pointerId);
                              setDrag({
                                mode: "resize-start",
                                pointerId: e.pointerId,
                                instance: seg.instance,
                                col: colIdx,
                                dateKey,
                                endMinute: Math.round(seg.endMinute),
                                previewStartMinute: Math.round(seg.startMinute / 15) * 15,
                                origDayStartMs: localDayStartMs(dateKey, viewerTz),
                                active: false,
                                downY: e.clientY,
                              });
                            }}
                          />
                        )}

                        <div className="cal-event-content">
                          <div className="cal-event-title-row">
                            <span className="cal-event-title">{seg.instance.event.title}</span>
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
                            <div className="cal-event-loc">{seg.instance.event.location}</div>
                          )}
                        </div>

                        {!readOnly && seg.isEndSegment && (
                          <div
                            className="cal-resize-handle bottom"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              gridColsRef.current?.setPointerCapture(e.pointerId);
                              setDrag({
                                mode: "resize-end",
                                pointerId: e.pointerId,
                                instance: seg.instance,
                                col: colIdx,
                                dateKey,
                                startMinute: Math.round(seg.startMinute),
                                previewEndMinute: Math.round(seg.endMinute / 15) * 15,
                                origDayEndMs: localDayEndMs(dateKey, viewerTz),
                                active: false,
                                downY: e.clientY,
                              });
                            }}
                          />
                        )}
                      </div>
                    );
                  })}

                  {drag?.mode === "create" && drag.col === colIdx && (
                    <DragGhost
                      startMinute={
                        drag.moved
                          ? Math.min(drag.anchorMinute, drag.currentMinute)
                          : Math.min(1380, drag.anchorMinute)
                      }
                      endMinute={
                        drag.moved
                          ? Math.max(
                              Math.min(drag.anchorMinute, drag.currentMinute) + 15,
                              Math.max(drag.anchorMinute, drag.currentMinute),
                            )
                          : Math.min(1440, Math.min(1380, drag.anchorMinute) + 60)
                      }
                      title={t("New event")}
                      color="#79d8bd"
                      use24Hour={use24Hour}
                    />
                  )}

                  {drag?.mode === "move" && drag.active && drag.previewCol === colIdx && (
                    <DragGhost
                      startMinute={drag.previewStartMinute}
                      endMinute={Math.min(1440, drag.previewStartMinute + drag.durationMinutes)}
                      title={drag.instance.event.title}
                      color={drag.instance.event.colorOverride ?? drag.instance.calendar.color}
                      use24Hour={use24Hour}
                    />
                  )}

                  {drag?.mode === "resize-end" && drag.active && drag.col === colIdx && (
                    <DragGhost
                      startMinute={drag.startMinute}
                      endMinute={drag.previewEndMinute}
                      title={drag.instance.event.title}
                      color={drag.instance.event.colorOverride ?? drag.instance.calendar.color}
                      use24Hour={use24Hour}
                    />
                  )}

                  {drag?.mode === "resize-start" && drag.active && drag.col === colIdx && (
                    <DragGhost
                      startMinute={drag.previewStartMinute}
                      endMinute={drag.endMinute}
                      title={drag.instance.event.title}
                      color={drag.instance.event.colorOverride ?? drag.instance.calendar.color}
                      use24Hour={use24Hour}
                    />
                  )}

                  {isToday && (
                    <div
                      className="cal-now-line"
                      style={{ top: `${(nowMinutes / 1440) * 100}%` }}
                      aria-hidden="true"
                    >
                      <span className="cal-now-dot" />
                    </div>
                  )}
                </div>
              );
            })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function DragGhost({
  startMinute,
  endMinute,
  title,
  color,
  use24Hour,
}: {
  startMinute: number;
  endMinute: number;
  title: string;
  color: string;
  use24Hour: boolean;
}) {
  const topPct = (startMinute / 1440) * 100;
  const heightPct = Math.max(1.04, ((endMinute - startMinute) / 1440) * 100);
  return (
    <div
      className="cal-event cal-drag-ghost"
      style={{
        top: `${topPct}%`,
        height: `${heightPct}%`,
        left: "2px",
        width: "calc(100% - 4px)",
        ["--ev-color" as string]: color,
      }}
    >
      <div className="cal-event-content">
        <div className="cal-event-title-row">
          <span className="cal-event-title">{title}</span>
        </div>
        <div className="cal-event-time">
          {`${formatMinutesAsClock(startMinute, use24Hour)} – ${formatMinutesAsClock(endMinute, use24Hour)}`}
        </div>
      </div>
    </div>
  );
}
