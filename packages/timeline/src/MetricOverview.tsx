"use client";

import { useId, useMemo } from "react";
import { OverviewViewport } from "./OverviewViewport";
import { constrainOverviewRange, metricOverviewGeometry } from "./overview";
import { useOverviewNavigation } from "./overviewNavigation";
import { GAP_ESTIMATE_OPACITY, getMetricInfo, zoomRange, type Capture, type MetricKey, type Range } from "./model";
import { useI18n } from "./i18n";
import { OverviewCalendar } from "./OverviewCalendar";

export type OverviewMarker = { id: string; time: number; label: string; color?: string; dashArray?: string | null };

/** Uses the same range handles and geometry as the Activity overview. */
export function MetricOverview({ data, metric, view, onView, bounds = data.bounds, onBoundsChange, calendar = false, markers, timeZone }: {
  data: Capture; metric: MetricKey; view: Range; onView: (view: Range) => void;
  bounds?: Range; onBoundsChange?: (bounds: Range) => void;
  calendar?: boolean;
  timeZone?: string;
  markers?: readonly OverviewMarker[];
}) {
  const { t } = useI18n();
  const interactive = !!onBoundsChange;
  const { host, handlers } = useOverviewNavigation({ interactive, bounds, view, archive: data.bounds, onBoundsChange });
  const geometry = useMemo(() => metricOverviewGeometry(data, metric, 600, bounds), [data, metric, bounds]);
  const info = getMetricInfo(data, metric);
  const gapMask = useId();
  const x = (time: number) => (time - bounds.start) / (bounds.end - bounds.start) * 1400;
  const plotMarkers: readonly OverviewMarker[] = markers ?? data.metricMarkers?.filter(marker => marker.key === metric) ?? [];
  const plot = <OverviewViewport data={data} bounds={bounds} view={view} onView={onView}>
    <svg viewBox="0 0 1400 44" preserveAspectRatio="none" aria-hidden="true">
      {geometry.estimatedSpans.length > 0 && <defs><mask id={gapMask} maskUnits="userSpaceOnUse" x="0" y="0" width="1400" height="44">
        <rect width="1400" height="44" fill="white" />
        {geometry.estimatedSpans.map(({ start, end }) => <rect key={start} x={x(start)} width={x(end) - x(start)} height="44"
          fill="black" opacity={1 - GAP_ESTIMATE_OPACITY} />)}
      </mask></defs>}
      <g mask={geometry.estimatedSpans.length ? `url(#${gapMask})` : undefined}>
        <path d={geometry.area} fill={info.color} opacity=".12" />
        <path d={geometry.line} stroke={info.color} strokeWidth="1.2" fill="none" />
        {geometry.points.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="1.2" fill={info.color} />)}
      </g>
      {plotMarkers.filter(marker => marker.time >= bounds.start && marker.time < bounds.end).map(marker => {
        const position = x(marker.time);
        return <line key={marker.id} x1={position} x2={position} y1="3" y2="41" stroke={marker.color ?? "#d4ab72"}
          strokeWidth="1" strokeDasharray={marker.dashArray === null ? undefined : marker.dashArray ?? "3 3"}>
          <title>{marker.label}</title>
        </line>;
      })}
    </svg>
  </OverviewViewport>;
  return <div ref={host} {...handlers} tabIndex={interactive ? 0 : undefined} role={interactive ? "group" : undefined}
    aria-label={interactive ? t("Overview time range") : undefined}
    title={interactive && !calendar ? t("Scroll to zoom overview; Shift-scroll to pan") : undefined}
    aria-description={interactive && calendar ? t("Scroll to zoom overview; Shift-scroll to pan") : undefined}
    onKeyDown={event => {
      if (!onBoundsChange || !["+", "=", "-"].includes(event.key)) return;
      event.preventDefault();
      const next = zoomRange(bounds, event.key === "-" ? 1.5 : 1 / 1.5, (bounds.start + bounds.end) / 2, data.bounds);
      onBoundsChange(constrainOverviewRange(next, view, data.bounds));
    }}>
    {calendar ? <OverviewCalendar epoch={data.epoch} bounds={bounds} timeZone={timeZone}>{plot}</OverviewCalendar> : plot}
  </div>;
}
