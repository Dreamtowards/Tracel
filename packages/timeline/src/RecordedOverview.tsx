"use client";
import { useEffect, useMemo, useState } from "react";
import { useI18n, useCaptureTime } from "./i18n";
import { OverviewViewport } from "./OverviewViewport";
import { compactCalendarDate, historyOverviewGeometry, overviewCalendarTicks } from "./overview";
import { useOverviewNavigation } from "./overviewNavigation";
import type { Capture, Range } from "./model";
import type { HistoryControls } from "./history";

export function RecordedOverview({ data, history, color, onView }: {
  data: Capture; history: HistoryControls; label?: string; color: string; onView: (view: Range, context?: Range) => void;
}) {
  const { t, duration } = useI18n();
  const { clock } = useCaptureTime(data);
  const bounds = history.overviewRange;
  const interactive = !!history.onOverviewBoundsChange;
  const { host, handlers } = useOverviewNavigation({
    interactive,
    bounds,
    view: history.view,
    archive: data.bounds,
    onBoundsChange: history.onOverviewBoundsChange,
  });
  const [width, setWidth] = useState(900);
  useEffect(() => {
    const element = host.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const resize = new ResizeObserver(() => setWidth(element.getBoundingClientRect().width));
    setWidth(element.getBoundingClientRect().width);
    resize.observe(element);
    return () => resize.disconnect();
  }, [host]);
  const { ticks, labels } = useMemo(() => overviewCalendarTicks(data.epoch, bounds, width), [data.epoch, bounds, width]);
  const crossDay = ticks.length > 0;
  const origin = Date.parse(data.epoch);
  const compactDay = (seconds: number) => compactCalendarDate(new Date(origin + seconds * 1000));
  const startDate = new Date(origin + bounds.start * 1000);
  const endDate = new Date(origin + bounds.end * 1000);
  const endMinusOne = new Date(origin + (bounds.end - 1) * 1000);
  const sameDay = compactCalendarDate(startDate) === compactCalendarDate(endMinusOne)
    && startDate.getFullYear() === endMinusOne.getFullYear();
  const endClock = sameDay && (compactCalendarDate(endDate) !== compactCalendarDate(startDate) || endDate.getFullYear() !== startDate.getFullYear())
    ? "24:00"
    : clock(bounds.end);
  const geometry = historyOverviewGeometry(history.preview?.cpu ?? [], bounds);
  const empty = !data.metrics.length && !data.activity.length && !data.background.length && !data.media.length && !data.afk.length;
  const status = history.loading ? `${t("Loading history in blocks")} · ${history.progress}`
    : empty ? t("No recorded metrics for this day. Enable collection in Settings.")
    : data.detailLevel ? t("Aggregated display · Zoom in for precise intervals. Statistics use original records.") : "";
  const rangeLabel = bounds.end - bounds.start >= 2 * 86400
    ? `${compactDay(bounds.start)} — ${compactDay(bounds.end - 1)}`
    : !sameDay
      ? `${compactDay(bounds.start)} ${clock(bounds.start)} — ${compactCalendarDate(endDate)} ${clock(bounds.end)}`
      : `${compactDay(bounds.start)} ${clock(bounds.start)} — ${endClock}`;
  return <div className="tx-overview">
    <div className="tx-overview-heading">
      <span>{t("Overview")}</span>
      <span role="status" className="tx-history-progress" title={status}>{status}</span>
      <span>{rangeLabel} <b>{duration(bounds.end - bounds.start)}</b></span>
    </div>
    <div ref={host} {...handlers} className="tx-overview-calendar"
      aria-label={interactive ? t("Overview time range") : undefined}
      title={interactive ? t("Scroll to zoom overview; Shift-scroll to pan") : undefined}>
      {crossDay && <div className="tx-overview-calendar-grid" aria-hidden="true">
        {ticks.map(tick => <i key={tick.time} className={tick.week ? "tx-overview-week" : "tx-overview-day"} style={{ left: `${tick.position * 100}%` }} />)}
      </div>}
      <OverviewViewport data={data} bounds={bounds} view={history.view} onView={view => onView(view, bounds)}>
        <svg viewBox="0 0 1400 44" preserveAspectRatio="none" aria-label={t("CPU")} role="img">
          <title>{t("Dots mark isolated CPU samples; gaps have no recorded coverage.")}</title>
          <path d={geometry.area} fill={color} opacity=".1" />
          <path d={geometry.line} fill="none" stroke={color} strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
          {geometry.points.map((point, i) => <circle key={i} cx={point.x} cy={point.y} r="1.3" fill={color} />)}
        </svg>
      </OverviewViewport>
      {crossDay ? <div className="tx-overview-calendar-labels" aria-hidden="true">
        {labels.map(label => {
          const value = new Date(origin + label.time * 1000);
          return <time key={label.time} dateTime={value.toISOString()} style={{
            left: `${label.position * 100}%`,
            transform: label.position * width < 24 ? "none" : label.position * width > width - 24 ? "translateX(-100%)" : undefined,
          }}>{compactCalendarDate(value)}</time>;
        })}
      </div> : <div className="tx-history-ticks" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => {
        const time = bounds.start + (bounds.end - bounds.start) * i / 6 - (i === 6 ? 1 : 0);
        return <span key={i}>{clock(time)}</span>;
      })}</div>}
    </div>
  </div>;
}
