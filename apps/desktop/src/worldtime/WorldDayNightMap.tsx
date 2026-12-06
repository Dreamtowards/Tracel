import { getZonedParts } from "@tracel/calendar/time";
import { getCityCoordinates } from "@tracel/calendar/timezone";
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  MAX_LAT,
  MIN_LAT,
  WORLD_COUNTRIES_PATH,
} from "@tracel/calendar/world-map";
import { useI18n } from "@tracel/timeline";
import { useMemo } from "react";
import {
  computeTerminatorPoints,
  formatTimeClock,
  type HourFormat,
  type WorldTimeLane,
} from "./model";

function projectX(lon: number): number {
  return ((lon + 180) / 360) * MAP_WIDTH;
}

function projectYUnclamped(lat: number): number {
  return ((MAX_LAT - lat) / (MAX_LAT - MIN_LAT)) * MAP_HEIGHT;
}

interface MapMarker {
  lane: WorldTimeLane;
  name: string;
  timeText: string;
  x: number;
  y: number;
  labelDx: number;
  labelDy: number;
  anchor: "start" | "end";
  isHome: boolean;
}

export function WorldDayNightMap({
  lanes,
  homeId,
  referenceUtcMs,
  isPreview,
  hourFormat,
  getDisplayName,
  onSelectHome,
}: {
  lanes: WorldTimeLane[];
  homeId: string;
  referenceUtcMs: number;
  isPreview: boolean;
  hourFormat: HourFormat;
  getDisplayName: (lane: WorldTimeLane) => string;
  onSelectHome: (laneId: string) => void;
}) {
  const { t } = useI18n();

  const { terminatorLinePath, nightFillPath } = useMemo(() => {
    const { points, nightSide } = computeTerminatorPoints(referenceUtcMs, 2);
    const coords = points.map((pt) => ({
      x: projectX(pt.lon),
      y: projectYUnclamped(pt.lat),
    }));
    if (coords.length === 0) {
      return { terminatorLinePath: "", nightFillPath: "" };
    }
    const linePath = coords
      .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(" ");
    const closeY = nightSide === "south" ? MAP_HEIGHT + 120 : -120;
    const fillPath = `${linePath} L${MAP_WIDTH} ${closeY} L0 ${closeY} Z`;
    return { terminatorLinePath: linePath, nightFillPath: fillPath };
  }, [referenceUtcMs]);

  const markers = useMemo<MapMarker[]>(() => {
    const raw: MapMarker[] = [];
    for (const lane of lanes) {
      const coords = getCityCoordinates(lane.timeZone);
      if (!coords) continue;
      const x = Math.max(8, Math.min(MAP_WIDTH - 8, projectX(coords.lon)));
      const y = Math.max(
        10,
        Math.min(MAP_HEIGHT - 10, projectYUnclamped(coords.lat)),
      );
      const parts = getZonedParts(referenceUtcMs, lane.timeZone);
      const timeText = formatTimeClock(parts.hour, parts.minute, hourFormat);
      const placeLeft = x > MAP_WIDTH - 135;
      raw.push({
        lane,
        name: getDisplayName(lane),
        timeText,
        x,
        y,
        labelDx: placeLeft ? -8 : 8,
        labelDy: 0,
        anchor: placeLeft ? "end" : "start",
        isHome: lane.id === homeId,
      });
    }

    // Light vertical de-confliction when two labels sit close horizontally & vertically.
    const sorted = raw.slice().sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const prevLabelY = prev.y + prev.labelDy;
      if (
        Math.abs(curr.x - prev.x) < 92 &&
        Math.abs(curr.y - prevLabelY) < 22
      ) {
        curr.labelDy = prevLabelY + 22 - curr.y;
      }
    }

    return raw;
  }, [lanes, homeId, referenceUtcMs, hourFormat, getDisplayName]);

  return (
    <section
      className="wt-world-map-section"
      aria-label={t("World day/night map")}
    >
      <div className="wt-world-map-frame">
        <div className="wt-world-map-status">
          <span className={`wt-world-map-pill${isPreview ? " is-preview" : ""}`}>
            <i aria-hidden="true" />
            <span>{isPreview ? t("Preview") : t("Live")}</span>
          </span>
        </div>

        <svg
          className="wt-world-map-svg"
          width={MAP_WIDTH}
          height={MAP_HEIGHT}
          viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={t("World day/night map")}
        >
          {/* Subtle 2-hour meridian lines (every 30 deg) */}
          {Array.from({ length: 11 }, (_, idx) => {
            const x = ((idx + 1) / 12) * MAP_WIDTH;
            return (
              <line
                key={idx}
                x1={x}
                y1={0}
                x2={x}
                y2={MAP_HEIGHT}
                className="wt-world-map-meridian"
              />
            );
          })}

          {/* Landmasses */}
          <path d={WORLD_COUNTRIES_PATH} className="wt-world-map-land" />

          {/* Night hemisphere overlay + solar terminator curve */}
          {nightFillPath && (
            <path d={nightFillPath} className="wt-world-map-night" />
          )}
          {terminatorLinePath && (
            <path
              d={terminatorLinePath}
              className="wt-world-map-terminator"
            />
          )}

          {/* City markers + two-line labels */}
          {markers.map((marker) => (
            <g
              key={marker.lane.id}
              className={`wt-world-map-marker${marker.isHome ? " is-home" : ""}`}
              transform={`translate(${marker.x}, ${marker.y})`}
              onClick={() => onSelectHome(marker.lane.id)}
            >
              <title>{`${marker.name} · ${marker.timeText}`}</title>
              {marker.isHome && (
                <circle r={7} className="wt-world-map-dot-halo" />
              )}
              <circle r={3.5} className="wt-world-map-dot" />
              <g
                className="wt-world-map-label-group"
                transform={`translate(${marker.labelDx}, ${marker.labelDy})`}
              >
                <text
                  textAnchor={marker.anchor}
                  y={-2}
                  className="wt-world-map-city"
                >
                  {marker.name}
                </text>
                <text
                  textAnchor={marker.anchor}
                  y={10}
                  className="wt-world-map-time"
                >
                  {marker.timeText}
                </text>
              </g>
            </g>
          ))}
        </svg>
      </div>
    </section>
  );
}
