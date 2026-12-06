import { useMemo, useState } from "react";
import { formatUtcOffsetLabel } from "./timeZoneCatalog";
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  MAX_LAT,
  MIN_LAT,
  WORLD_COUNTRIES_PATH,
  WORLD_MARITIME_PATH,
} from "./worldMapPath";

const BAND_WIDTH = MAP_WIDTH / 24;

function projectX(lon: number): number {
  return ((lon + 180) / 360) * MAP_WIDTH;
}

function projectY(lat: number): number {
  const clamped = Math.max(MIN_LAT, Math.min(MAX_LAT, lat));
  return ((MAX_LAT - clamped) / (MAX_LAT - MIN_LAT)) * MAP_HEIGHT;
}

interface BandSpec {
  hour: number;
  x: number;
  width: number;
}

const BANDS: BandSpec[] = [
  { hour: -12, x: 0, width: BAND_WIDTH / 2 },
  ...Array.from({ length: 23 }, (_, idx) => {
    const hour = idx - 11;
    return {
      hour,
      x: (hour + 12) * BAND_WIDTH - BAND_WIDTH / 2,
      width: BAND_WIDTH,
    };
  }),
  { hour: 12, x: MAP_WIDTH - BAND_WIDTH / 2, width: BAND_WIDTH / 2 },
];

function bandRectsForOffset(offsetMinutes: number): Array<{ x: number; width: number }> {
  const hours = offsetMinutes / 60;
  if (hours >= 12) {
    return [{ x: MAP_WIDTH - BAND_WIDTH / 2, width: BAND_WIDTH / 2 }];
  }
  if (hours <= -12) {
    return [{ x: 0, width: BAND_WIDTH / 2 }];
  }
  const center = (hours + 12) * BAND_WIDTH;
  return [{ x: Math.max(0, center - BAND_WIDTH / 2), width: BAND_WIDTH }];
}

const TICK_HOURS = [-12, -8, -4, 0, 4, 8, 12];

export function WorldTimeZoneMap({
  activeOffsetMinutes,
  activeCoords,
  activeLabel,
  filterOffsetHour,
  hintText,
  onSelectOffsetHour,
}: {
  activeOffsetMinutes: number | null;
  activeCoords: { lon: number; lat: number } | null;
  activeLabel?: string;
  filterOffsetHour?: number | null;
  hintText?: string;
  onSelectOffsetHour?: (hour: number) => void;
}) {
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);

  const highlightOffsetMinutes = useMemo(() => {
    if (hoveredHour !== null) return hoveredHour * 60;
    if (activeOffsetMinutes !== null) return activeOffsetMinutes;
    if (filterOffsetHour !== null && filterOffsetHour !== undefined) {
      return filterOffsetHour * 60;
    }
    return null;
  }, [hoveredHour, activeOffsetMinutes, filterOffsetHour]);

  const highlightRects = useMemo(
    () =>
      highlightOffsetMinutes !== null
        ? bandRectsForOffset(highlightOffsetMinutes)
        : [],
    [highlightOffsetMinutes],
  );

  const pin = useMemo(() => {
    if (!activeCoords) return null;
    return {
      x: Math.max(6, Math.min(MAP_WIDTH - 6, projectX(activeCoords.lon))),
      y: Math.max(6, Math.min(MAP_HEIGHT - 6, projectY(activeCoords.lat))),
    };
  }, [activeCoords]);

  const offsetBadge = useMemo(() => {
    if (hoveredHour !== null) {
      return formatUtcOffsetLabel(hoveredHour * 60);
    }
    if (activeOffsetMinutes !== null) {
      return formatUtcOffsetLabel(activeOffsetMinutes);
    }
    if (filterOffsetHour !== null && filterOffsetHour !== undefined) {
      return formatUtcOffsetLabel(filterOffsetHour * 60);
    }
    return null;
  }, [hoveredHour, activeOffsetMinutes, filterOffsetHour]);

  const headerLabel = useMemo(() => {
    if (hoveredHour !== null) return hintText ?? "UTC";
    if (activeLabel) return activeLabel;
    return hintText ?? null;
  }, [hoveredHour, activeLabel, hintText]);

  return (
    <div className="tzp-map-wrap">
      <div className="tzp-map-header">
        <span className="tzp-map-title">{headerLabel ?? ""}</span>
        {offsetBadge && <span className="tzp-map-badge">{offsetBadge}</span>}
      </div>

      <svg
        className="tzp-map-svg"
        width={MAP_WIDTH}
        height={MAP_HEIGHT}
        viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
        role="img"
        aria-label={offsetBadge ? `${offsetBadge}${activeLabel ? ` · ${activeLabel}` : ""}` : hintText ?? "World time zones"}
        onMouseLeave={() => setHoveredHour(null)}
      >
        {/* Interactive UTC timezone bands */}
        {BANDS.map((band) => {
          const isFilter = filterOffsetHour === band.hour;
          return (
            <rect
              key={band.hour}
              x={band.x}
              y={0}
              width={band.width}
              height={MAP_HEIGHT}
              className={`tzp-map-band${isFilter ? " is-filtered" : ""}`}
              onMouseEnter={() => setHoveredHour(band.hour)}
              onClick={() => onSelectOffsetHour?.(band.hour)}
            />
          );
        })}

        {/* Meridian grid lines */}
        {Array.from({ length: 24 }, (_, i) => {
          const x = i * BAND_WIDTH + BAND_WIDTH / 2;
          return (
            <line
              key={i}
              x1={x}
              y1={0}
              x2={x}
              y2={MAP_HEIGHT}
              className="tzp-map-grid"
            />
          );
        })}
        <line
          x1={projectX(0)}
          y1={0}
          x2={projectX(0)}
          y2={MAP_HEIGHT}
          className="tzp-map-meridian-zero"
        />

        {/* Active / hovered UTC band highlight */}
        {highlightRects.map((rect, idx) => (
          <g key={idx} className="tzp-map-active-band">
            <rect
              x={rect.x}
              y={0}
              width={rect.width}
              height={MAP_HEIGHT}
            />
            <line x1={rect.x} y1={0} x2={rect.x} y2={MAP_HEIGHT} />
            <line
              x1={rect.x + rect.width}
              y1={0}
              x2={rect.x + rect.width}
              y2={MAP_HEIGHT}
            />
          </g>
        ))}

        <path d={WORLD_COUNTRIES_PATH} className="tzp-map-land" />
        <path d={WORLD_MARITIME_PATH} className="tzp-map-maritime" />

        {/* City marker pin */}
        {pin && (
          <g className="tzp-map-pin" transform={`translate(${pin.x}, ${pin.y})`}>
            <circle r={11} className="tzp-map-pin-halo" />
            <circle r={4.2} className="tzp-map-pin-core" />
          </g>
        )}
      </svg>

      <div className="tzp-map-footer">
        <div className="tzp-map-ticks" aria-hidden="true">
          {TICK_HOURS.map((h) => (
            <span key={h}>{h === 0 ? "UTC" : h > 0 ? `+${h}` : `−${Math.abs(h)}`}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
