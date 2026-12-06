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
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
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

function wrapPanX(panX: number): number {
  return ((panX % MAP_WIDTH) + MAP_WIDTH) % MAP_WIDTH;
}

interface MapMarker {
  lane: WorldTimeLane;
  name: string;
  timeText: string;
  x: number;
  y: number;
  labelDx: number;
  labelDy: number;
  isHome: boolean;
}

export function WorldDayNightMap({
  lanes,
  homeId,
  referenceUtcMs,
  isPreview,
  hourFormat,
  height,
  getDisplayName,
  onSelectHome,
}: {
  lanes: WorldTimeLane[];
  homeId: string;
  referenceUtcMs: number;
  isPreview: boolean;
  hourFormat: HourFormat;
  height: number;
  getDisplayName: (lane: WorldTimeLane) => string;
  onSelectHome: (laneId: string) => void;
}) {
  const { t } = useI18n();
  const sectionRef = useRef<HTMLElement>(null);
  const [containerSize, setContainerSize] = useState<{
    width: number;
    height: number;
  }>({ width: 960, height });
  const [panX, setPanX] = useState(0);
  const [isPanning, setIsPanning] = useState(false);

  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startPanX: number;
    uiScale: number;
    svgUnitsPerCssPx: number;
  } | null>(null);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const syncSize = () => {
      const nextW = el.clientWidth;
      const nextH = el.clientHeight;
      if (nextW > 0 && nextH > 0) {
        setContainerSize((prev) =>
          prev.width === nextW && prev.height === nextH
            ? prev
            : { width: nextW, height: nextH },
        );
      }
    };
    syncSize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const effectiveHeight = Math.max(120, containerSize.height || height);
  const effectiveWidth = Math.max(240, containerSize.width);
  const viewWidth = Math.max(
    MAP_WIDTH * 0.5,
    (effectiveWidth / effectiveHeight) * MAP_HEIGHT,
  );
  const pxToSvg = MAP_HEIGHT / effectiveHeight;

  const baseOffset = panX - MAP_WIDTH / 2;
  const minTile = Math.floor((-viewWidth / 2 - baseOffset) / MAP_WIDTH);
  const maxTile = Math.floor((viewWidth / 2 - baseOffset) / MAP_WIDTH);
  const tiles = useMemo(() => {
    const indices: number[] = [];
    for (let tile = minTile; tile <= maxTile; tile += 1) {
      indices.push(tile);
    }
    return indices;
  }, [minTile, maxTile]);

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
      .map(
        (pt, idx) =>
          `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`,
      )
      .join(" ");
    const closeY = nightSide === "south" ? MAP_HEIGHT + 120 : -120;
    const fillPath = `${linePath} L${MAP_WIDTH} ${closeY} L0 ${closeY} Z`;
    return { terminatorLinePath: linePath, nightFillPath: fillPath };
  }, [referenceUtcMs]);

  const markers = useMemo<MapMarker[]>(() => {
    const minY = 10 * pxToSvg;
    const maxY = MAP_HEIGHT - 16 * pxToSvg;
    const horizThreshold = 90 * pxToSvg;
    const vertGap = 20 * pxToSvg;
    const raw: MapMarker[] = [];

    for (const lane of lanes) {
      const coords = getCityCoordinates(lane.timeZone);
      if (!coords) continue;
      const x = wrapPanX(projectX(coords.lon));
      const y = Math.max(minY, Math.min(maxY, projectYUnclamped(coords.lat)));
      const parts = getZonedParts(referenceUtcMs, lane.timeZone);
      const timeText = formatTimeClock(parts.hour, parts.minute, hourFormat);
      raw.push({
        lane,
        name: getDisplayName(lane),
        timeText,
        x,
        y,
        labelDx: 7 * pxToSvg,
        labelDy: 0,
        isHome: lane.id === homeId,
      });
    }

    // Light vertical de-confliction when two labels sit close horizontally & vertically.
    const sorted = raw.slice().sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const prevLabelY = prev.y + prev.labelDy;
      const dx = Math.min(
        Math.abs(curr.x - prev.x),
        MAP_WIDTH - Math.abs(curr.x - prev.x),
      );
      if (dx < horizThreshold && Math.abs(curr.y - prevLabelY) < vertGap) {
        curr.labelDy = prevLabelY + vertGap - curr.y;
      }
    }

    return raw;
  }, [lanes, homeId, referenceUtcMs, hourFormat, getDisplayName, pxToSvg]);

  const handleFramePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) return;
    if ((event.target as Element | null)?.closest(".wt-world-map-marker")) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const uiScale =
      event.currentTarget.offsetWidth > 0
        ? rect.width / event.currentTarget.offsetWidth
        : 1;
    panDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startPanX: panX,
      uiScale: uiScale || 1,
      svgUnitsPerCssPx: viewWidth / effectiveWidth,
    };
    setIsPanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleFramePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const drag = panDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dxCss = (event.clientX - drag.startX) / drag.uiScale;
    setPanX(wrapPanX(drag.startPanX + dxCss * drag.svgUnitsPerCssPx));
  };

  const handleFramePointerEnd = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const drag = panDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    panDragRef.current = null;
    setIsPanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleFrameDoubleClick = (
    event: React.MouseEvent<HTMLDivElement>,
  ) => {
    if ((event.target as Element | null)?.closest(".wt-world-map-marker")) {
      return;
    }
    setPanX(0);
  };

  return (
    <section
      ref={sectionRef}
      className="wt-world-map-section"
      style={{ height: `${height}px` }}
      aria-label={t("World day/night map")}
    >
      <div
        className={`wt-world-map-frame${isPanning ? " is-panning" : ""}`}
        onPointerDown={handleFramePointerDown}
        onPointerMove={handleFramePointerMove}
        onPointerUp={handleFramePointerEnd}
        onPointerCancel={handleFramePointerEnd}
        onDoubleClick={handleFrameDoubleClick}
      >
        <div className="wt-world-map-status">
          <span className={`wt-world-map-pill${isPreview ? " is-preview" : ""}`}>
            <i aria-hidden="true" />
            <span>{isPreview ? t("Preview") : t("Live")}</span>
          </span>
        </div>

        <svg
          className="wt-world-map-svg"
          viewBox={`${-viewWidth / 2} 0 ${viewWidth} ${MAP_HEIGHT}`}
          preserveAspectRatio="xMidYMid slice"
          role="img"
          aria-label={t("World day/night map")}
        >
          {tiles.map((tile) => (
            <g
              key={tile}
              transform={`translate(${baseOffset + tile * MAP_WIDTH}, 0)`}
            >
              {/* Subtle 2-hour meridian lines (every 30 deg, seam included once) */}
              {Array.from({ length: 12 }, (_, idx) => {
                const x = (idx / 12) * MAP_WIDTH;
                return (
                  <line
                    key={idx}
                    x1={x}
                    y1={0}
                    x2={x}
                    y2={MAP_HEIGHT}
                    strokeWidth={pxToSvg}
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
                  strokeWidth={1.25 * pxToSvg}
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
                    <circle
                      r={6.5 * pxToSvg}
                      className="wt-world-map-dot-halo"
                    />
                  )}
                  <circle
                    r={3 * pxToSvg}
                    strokeWidth={0.9 * pxToSvg}
                    className="wt-world-map-dot"
                  />
                  <g
                    className="wt-world-map-label-group"
                    transform={`translate(${marker.labelDx}, ${marker.labelDy})`}
                  >
                    <text
                      textAnchor="start"
                      y={-1.5 * pxToSvg}
                      fontSize={11 * pxToSvg}
                      strokeWidth={2.5 * pxToSvg}
                      className="wt-world-map-city"
                    >
                      {marker.name}
                    </text>
                    <text
                      textAnchor="start"
                      y={9.5 * pxToSvg}
                      fontSize={9.5 * pxToSvg}
                      strokeWidth={2.2 * pxToSvg}
                      className="wt-world-map-time"
                    >
                      {marker.timeText}
                    </text>
                  </g>
                </g>
              ))}
            </g>
          ))}
        </svg>
      </div>
    </section>
  );
}
