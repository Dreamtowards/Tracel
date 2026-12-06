import { getZonedParts } from "@tracel/calendar/time";
import { getCityCoordinates } from "@tracel/calendar/timezone";
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  MAX_LAT,
  MIN_LAT,
  WORLD_COUNTRIES_PATH,
  WORLD_MARITIME_PATH,
} from "@tracel/calendar/world-map";
import { useI18n } from "@tracel/timeline";
import {
  useEffect,
  useId,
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

const MIN_MAP_ZOOM = 1;
const MAX_MAP_ZOOM = 6;

function projectX(lon: number): number {
  return ((lon + 180) / 360) * MAP_WIDTH;
}

function projectYUnclamped(lat: number): number {
  return ((MAX_LAT - lat) / (MAX_LAT - MIN_LAT)) * MAP_HEIGHT;
}

function wrapPanX(panX: number): number {
  return ((panX % MAP_WIDTH) + MAP_WIDTH) % MAP_WIDTH;
}

function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_MAP_ZOOM;
  return Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, zoom));
}

function calcViewMetrics(zoom: number, effWidth: number, effHeight: number) {
  const viewHeight = MAP_HEIGHT / zoom;
  const viewWidth = Math.max(
    (MAP_WIDTH * 0.5) / zoom,
    (effWidth / effHeight) * viewHeight,
  );
  const maxViewY = Math.max(0, MAP_HEIGHT - viewHeight);
  return { viewWidth, viewHeight, maxViewY };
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
  softTerminator,
  height,
  getDisplayName,
  onSelectHome,
}: {
  lanes: WorldTimeLane[];
  homeId: string;
  referenceUtcMs: number;
  isPreview: boolean;
  hourFormat: HourFormat;
  softTerminator: boolean;
  height: number;
  getDisplayName: (lane: WorldTimeLane) => string;
  onSelectHome: (laneId: string) => void;
}) {
  const { t } = useI18n();
  const blurFilterId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{
    width: number;
    height: number;
  }>({ width: 960, height });
  const [viewport, setViewport] = useState<{
    zoom: number;
    panX: number;
    viewY: number;
  }>({ zoom: 1, panX: 0, viewY: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPanX: number;
    startViewY: number;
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
  const { viewWidth, viewHeight, maxViewY } = calcViewMetrics(
    viewport.zoom,
    effectiveWidth,
    effectiveHeight,
  );
  const viewY = Math.max(0, Math.min(maxViewY, viewport.viewY));
  const pxToSvg = viewHeight / effectiveHeight;

  const sizeSnapshotRef = useRef({
    effectiveWidth,
    effectiveHeight,
    maxViewY,
  });
  sizeSnapshotRef.current = {
    effectiveWidth,
    effectiveHeight,
    maxViewY,
  };

  useEffect(() => {
    const frameEl = frameRef.current;
    if (!frameEl) return;
    const handleWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) < 0.01) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = frameEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const normX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      const normY = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      const factor = Math.max(
        0.65,
        Math.min(1.5, Math.exp(-event.deltaY * 0.0016)),
      );
      const { effectiveWidth: effW, effectiveHeight: effH } =
        sizeSnapshotRef.current;

      setViewport((prev) => {
        const nextZoom = clampZoom(prev.zoom * factor);
        if (Math.abs(nextZoom - prev.zoom) < 1e-4) return prev;
        const oldMetrics = calcViewMetrics(prev.zoom, effW, effH);
        const newMetrics = calcViewMetrics(nextZoom, effW, effH);
        const oldViewY = Math.max(0, Math.min(oldMetrics.maxViewY, prev.viewY));
        const oldCursorSvgX =
          -oldMetrics.viewWidth / 2 + normX * oldMetrics.viewWidth;
        const newCursorSvgX =
          -newMetrics.viewWidth / 2 + normX * newMetrics.viewWidth;
        const nextPanX = wrapPanX(prev.panX + (newCursorSvgX - oldCursorSvgX));
        const oldCursorSvgY = oldViewY + normY * oldMetrics.viewHeight;
        const nextViewY = Math.max(
          0,
          Math.min(
            newMetrics.maxViewY,
            oldCursorSvgY - normY * newMetrics.viewHeight,
          ),
        );
        return {
          zoom: nextZoom,
          panX: nextPanX,
          viewY: nextViewY,
        };
      });
    };

    frameEl.addEventListener("wheel", handleWheel, { passive: false });
    return () => frameEl.removeEventListener("wheel", handleWheel);
  }, []);

  const baseOffset = viewport.panX - MAP_WIDTH / 2;
  const minTile = Math.floor((-viewWidth / 2 - baseOffset) / MAP_WIDTH);
  const maxTile = Math.floor((viewWidth / 2 - baseOffset) / MAP_WIDTH);
  const tiles = useMemo(() => {
    const indices: number[] = [];
    for (let tile = minTile; tile <= maxTile; tile += 1) {
      indices.push(tile);
    }
    return indices;
  }, [minTile, maxTile]);

  const { terminatorCoords, nightSide, terminatorLinePath, nightFillPath } =
    useMemo(() => {
      const { points, nightSide: side } = computeTerminatorPoints(
        referenceUtcMs,
        2,
      );
      const coords = points.map((pt) => ({
        x: projectX(pt.lon),
        y: projectYUnclamped(pt.lat),
      }));
      if (coords.length === 0) {
        return {
          terminatorCoords: coords,
          nightSide: side,
          terminatorLinePath: "",
          nightFillPath: "",
        };
      }
      const linePath = coords
        .map(
          (pt, idx) =>
            `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`,
        )
        .join(" ");
      const closeY = side === "south" ? MAP_HEIGHT + 140 : -140;
      const fillPath = `${linePath} L${MAP_WIDTH} ${closeY} L0 ${closeY} Z`;
      return {
        terminatorCoords: coords,
        nightSide: side,
        terminatorLinePath: linePath,
        nightFillPath: fillPath,
      };
    }, [referenceUtcMs]);

  const { continuousNightPath, blurMinX, blurSpanW } = useMemo(() => {
    if (!softTerminator || terminatorCoords.length === 0) {
      return { continuousNightPath: "", blurMinX: 0, blurSpanW: MAP_WIDTH };
    }
    const startTile = minTile - 1;
    const endTile = maxTile + 1;
    const segments: string[] = [];
    for (let tile = startTile; tile <= endTile; tile += 1) {
      const tx = baseOffset + tile * MAP_WIDTH;
      for (let idx = 0; idx < terminatorCoords.length; idx += 1) {
        if (tile > startTile && idx === 0) continue;
        const pt = terminatorCoords[idx];
        const cmd = tile === startTile && idx === 0 ? "M" : "L";
        segments.push(`${cmd}${(tx + pt.x).toFixed(1)} ${pt.y.toFixed(1)}`);
      }
    }
    const closeY = nightSide === "south" ? MAP_HEIGHT + 140 : -140;
    const startX = baseOffset + startTile * MAP_WIDTH;
    const endX = baseOffset + (endTile + 1) * MAP_WIDTH;
    segments.push(`L${endX.toFixed(1)} ${closeY}`);
    segments.push(`L${startX.toFixed(1)} ${closeY} Z`);
    return {
      continuousNightPath: segments.join(" "),
      blurMinX: startX,
      blurSpanW: endX - startX,
    };
  }, [
    softTerminator,
    terminatorCoords,
    nightSide,
    minTile,
    maxTile,
    baseOffset,
  ]);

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
    const isPrimary = event.button === 0;
    const isMiddle = event.button === 1;
    if (!isPrimary && !isMiddle) return;
    if (
      isPrimary &&
      (event.target as Element | null)?.closest(".wt-world-map-marker")
    ) {
      return;
    }
    if (isMiddle) {
      event.preventDefault();
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const uiScale =
      event.currentTarget.offsetWidth > 0
        ? rect.width / event.currentTarget.offsetWidth
        : 1;
    panDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startPanX: viewport.panX,
      startViewY: viewY,
      uiScale: uiScale || 1,
      svgUnitsPerCssPx: pxToSvg,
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
    const dyCss = (event.clientY - drag.startY) / drag.uiScale;
    const nextPanX = wrapPanX(drag.startPanX + dxCss * drag.svgUnitsPerCssPx);
    const nextViewY = Math.max(
      0,
      Math.min(
        sizeSnapshotRef.current.maxViewY,
        drag.startViewY - dyCss * drag.svgUnitsPerCssPx,
      ),
    );
    setViewport((prev) =>
      prev.panX === nextPanX && prev.viewY === nextViewY
        ? prev
        : { ...prev, panX: nextPanX, viewY: nextViewY },
    );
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
    setViewport({ zoom: 1, panX: 0, viewY: 0 });
  };

  return (
    <section
      ref={sectionRef}
      className="wt-world-map-section"
      style={{ height: `${height}px` }}
      aria-label={t("World day/night map")}
    >
      <div
        ref={frameRef}
        className={`wt-world-map-frame${isPanning ? " is-panning" : ""}`}
        onMouseDown={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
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
          viewBox={`${-viewWidth / 2} ${viewY} ${viewWidth} ${viewHeight}`}
          preserveAspectRatio="xMidYMid slice"
          role="img"
          aria-label={t("World day/night map")}
        >
          {softTerminator && (
            <defs>
              <filter
                id={blurFilterId}
                filterUnits="userSpaceOnUse"
                x={blurMinX - 80}
                y={-180}
                width={blurSpanW + 160}
                height={MAP_HEIGHT + 360}
              >
                <feGaussianBlur stdDeviation={12} />
              </filter>
            </defs>
          )}

          {/* Layer 1: Tiled meridians & landmasses */}
          {tiles.map((tile) => (
            <g
              key={`land-${tile}`}
              transform={`translate(${baseOffset + tile * MAP_WIDTH}, 0)`}
            >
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
              <path d={WORLD_COUNTRIES_PATH} className="wt-world-map-land" />
              <path d={WORLD_MARITIME_PATH} className="wt-world-map-maritime" />
            </g>
          ))}

          {/* Layer 2: Night hemisphere & solar terminator */}
          {softTerminator ? (
            continuousNightPath && (
              <path
                d={continuousNightPath}
                filter={`url(#${blurFilterId})`}
                className="wt-world-map-night"
              />
            )
          ) : (
            tiles.map((tile) => (
              <g
                key={`night-${tile}`}
                transform={`translate(${baseOffset + tile * MAP_WIDTH}, 0)`}
              >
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
              </g>
            ))
          )}

          {/* Layer 3: Tiled city markers + two-line labels */}
          {tiles.map((tile) => (
            <g
              key={`markers-${tile}`}
              transform={`translate(${baseOffset + tile * MAP_WIDTH}, 0)`}
            >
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
