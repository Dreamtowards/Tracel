"use client";
import { useI18n, useCaptureTime } from "./i18n";
import { localDayStartMs, utcMsToDateKey } from "./timeZone";

import { useLayoutEffect, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight, CreditCard, GripHorizontal, RotateCcw } from "lucide-react";
import type { TimelineAppearance } from "./DisplaySettings";
import { CurrentTimeLine } from "./CurrentTimeLine";
import { placeMarkerLabels } from "./markerLabels";
import { foregroundAppIntervals } from "./foreground";
import { backgroundTracks } from "./backgroundTracks";
import { projectLiveGpuTimeline, updateLiveGpuHistory, type LiveGpuHistory, type LiveGpuSnapshot } from "./liveGpuTimeline";
import { intervalIndex } from "./intervalIndex";
import { metricSamples } from "./metricIndex";
import { frameQueue } from "./frameQueue";
import { compactCalendarDate, overviewCalendarTicks } from "./overview";
import { isTrackHidden, type TrackSource } from "./trackVisibility";
import {
  Capture,
  Range,
  MetricKey,
  clampRange,
  zoomRange,
  clock,
  dateLabel,
  duration as compactDuration,
  overlap,
  DAY,
  GAP_ESTIMATE_OPACITY,
  sampleEnd,
  metricAt,
  metricDisplayMean,
  metricSampleAt,
  type MetricSample,
  type MetricMarker,
  getMetricInfo,
  relativeTime,
} from "./model";

type Track = {
  id: string;
  name: string;
  subtitle?: string;
  height: number;
  baseHeight?: number;
  kind: "group" | "app" | "context" | "background" | "afk" | "metric" | "media";
  keys?: MetricKey[];
  details?: MetricKey[];
  appId?: string;
  group?: string;
  liveGpuDetails?: boolean;
  liveGpuMetric?: boolean;
};
export type TimelinePalette = {
  background: string; grid: string; divider: string; group: string; focus: string; selection: string;
  text?: string; muted?: string;
};
const defaultPalette: TimelinePalette = {
  background: "#101416", grid: "#22292d", divider: "#242b2e", group: "#151a1d", focus: "#bacbbd12", selection: "#d7b17a",
};
type Props = {
  initialLabelWidth?: number;
  labelWidth?: number;
  onLabelWidthChange?: (width: number) => void;
  renderTrackLabel?: (track: Pick<Track, "id" | "kind" | "name" | "subtitle">) => ReactNode;
  renderTrackAction?: (track: Pick<Track, "id" | "kind" | "name" | "subtitle">) => ReactNode;
  activeMetric?: MetricKey;
  onMetricFocus?: (key: MetricKey) => void;
  formatMetricSample?: (key: MetricKey, sample: MetricSample | null) => string;
  compactMarkerLabels?: boolean;
  calendarAxis?: boolean;
  timeZone?: string;
  showWeekDividers?: boolean;
  showAxisWeekdays?: boolean;
  relativeTime?: boolean;
  onReorderMetricGroups?: (groupIds: string[]) => void;
  onReorderMetricTracks?: (groupId: string, trackIds: string[]) => void;
  hiddenSources?: readonly TrackSource[];
  liveGpu?: LiveGpuSnapshot | null;
  data: Capture;
  view: Range;
  selection: Range | null;
  mode: "select" | "pan";
  focus: string | null;
  focusIds?: readonly string[];
  appearance: TimelineAppearance;
  palette?: TimelinePalette;
  renderTrackHeaders?: (headers: ReactElement) => ReactNode;
  onView: (r: Range) => void;
  onSelect: (r: Range | null) => void;
  onFocus: (id: string | null) => void;
};
const defaultLabelWidth = 192;
const noHiddenSources: readonly TrackSource[] = [];
const markerIcons = { rotate: RotateCcw, card: CreditCard };
const markerColors = { rotate: "#a1d0c5", card: "#e6bc80" };
const markerIconSize = 10;
const emptyMarkers: readonly MetricMarker[] = [];

function lowerBoundMarkerTime(list: readonly MetricMarker[], time: number) {
  let low = 0, high = list.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (list[mid].time < time) low = mid + 1;
    else high = mid;
  }
  return low;
}

function indexMarkersByKey(markers: readonly MetricMarker[] | undefined) {
  const index = new Map<MetricKey, MetricMarker[]>();
  if (!markers?.length) return index;
  for (const marker of markers) {
    const list = index.get(marker.key);
    if (list) list.push(marker);
    else index.set(marker.key, [marker]);
  }
  for (const list of index.values()) {
    list.sort((a, b) => a.time - b.time);
  }
  return index;
}

function markersInRange(index: Map<MetricKey, MetricMarker[]>, keys: readonly MetricKey[], start: number, end: number) {
  const result: MetricMarker[] = [];
  for (const key of keys) {
    const list = index.get(key);
    if (!list?.length) continue;
    for (let i = lowerBoundMarkerTime(list, start); i < list.length && list[i].time < end; i++) {
      result.push(list[i]);
    }
  }
  return result;
}
type MarkerLabel = { marker: MetricMarker; rowId: string; x: number; y: number; width: number; iconOnly: boolean };
type MetricPixelBuffers = { totals: Float64Array; weights: Float64Array; gapWeights?: Float64Array };

export function Timeline({
  initialLabelWidth = defaultLabelWidth,
  labelWidth: controlledLabelWidth,
  onLabelWidthChange,
  renderTrackLabel,
  renderTrackAction,
  activeMetric,
  onMetricFocus,
  formatMetricSample,
  compactMarkerLabels = false,
  calendarAxis = false,
  timeZone,
  showWeekDividers = false,
  showAxisWeekdays = false,
  relativeTime: showRelativeTime = false,
  onReorderMetricGroups,
  onReorderMetricTracks,
  hiddenSources = noHiddenSources,
  liveGpu,
  data,
  view,
  selection,
  mode,
  focus,
  focusIds,
  appearance,
  palette = defaultPalette,
  renderTrackHeaders,
  onView,
  onSelect,
  onFocus,
}: Props) {
  const { t, duration, locale } = useI18n();
  const { clock, dateLabel } = useCaptureTime(data, timeZone);
  const shortWeekday = useMemo(() => calendarAxis ? new Intl.DateTimeFormat(locale, { weekday: "short", timeZone }) : null, [calendarAxis, locale, timeZone]);
  const slashDate = useMemo(() => calendarAxis ? new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", timeZone }) : null, [calendarAxis, locale, timeZone]);
  const [labelWidth, setLabelWidth] = useState(controlledLabelWidth ?? initialLabelWidth);
  const labelDrag = useRef<{ x: number; width: number; scale: number; lastWidth: number } | null>(null);
  useEffect(() => {
    if (controlledLabelWidth !== undefined && !labelDrag.current) {
      setLabelWidth(controlledLabelWidth);
    }
  }, [controlledLabelWidth]);
  const [hostWidth, setHostWidth] = useState(900);
  const maximumLabelWidth = Math.max(128, Math.min(480, hostWidth - 180));
  const LABEL = Math.min(labelWidth, maximumLabelWidth);
  const [closed, setClosed] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string[]>(["foreground"]);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [width, setWidth] = useState(900);
  const [viewport, setViewport] = useState({ top: 0, bottom: 700 });
  const pointerFrames = useMemo(() => frameQueue(), []);
  useEffect(() => () => pointerFrames.clear(), [pointerFrames]);
  const host = useRef<HTMLDivElement>(null),
    surface = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    cursor = useRef<HTMLDivElement>(null),
    sampleDot = useRef<HTMLDivElement>(null),
    tip = useRef<HTMLDivElement>(null);
  type ReorderDrag = {
    kind: "group" | "metric";
    rowId: string;
    groupId?: string;
    startX: number;
    startY: number;
    active: boolean;
    targetIndex: number | null;
    indicatorY: number | null;
  };
  const [reorder, setReorder] = useState<ReorderDrag | null>(null);
  const reorderRef = useRef<ReorderDrag | null>(null);
  const suppressClickRef = useRef(false);
  const state = useRef({ view, mode, onView, onSelect, onFocus, data });
  const metricPixels = useRef<MetricPixelBuffers | null>(null);
  const [markerLabels, setMarkerLabels] = useState<MarkerLabel[]>([]);
  state.current = { view, mode, onView, onSelect, onFocus, data };
  const drag = useRef<{
    x: number;
    time: number;
    view: Range;
    pan: boolean;
    moved: boolean;
  } | null>(null);
  const apps = useMemo(() => new Map(data.apps.map(app => [app.id, app])), [data.apps]);
  const { apps: presenceApps, intervals: presence, total: presenceCount } = useMemo(
    () => backgroundTracks(data.apps, data.background), [data.apps, data.background],
  );
  const foreground = useMemo(() => intervalIndex(foregroundAppIntervals(data.activity, data.apps)), [data.activity, data.apps]);
  const activity = useMemo(() => intervalIndex(data.activity), [data.activity]);
  const idle = useMemo(() => intervalIndex(data.afk), [data.afk]);
  const media = useMemo(() => intervalIndex(data.media), [data.media]);
  const hasLiveGpu = liveGpu !== undefined;
  const expandedGpuIds = useMemo(() => hasLiveGpu && !closed.includes("performance") && !isTrackHidden("gpu", hiddenSources)
    ? expanded.filter(id => id.startsWith("adapter:")).map(id => id.slice("adapter:".length)) : [], [expanded, closed, hiddenSources, hasLiveGpu]);
  const [liveGpuHistory, setLiveGpuHistory] = useState<LiveGpuHistory>(() => new Map());
  useEffect(() => {
    const now = Date.now();
    setLiveGpuHistory(previous => updateLiveGpuHistory(previous, liveGpu, expandedGpuIds, now));
  }, [liveGpu, expandedGpuIds]);
  const liveGpuTimeline = useMemo(() => projectLiveGpuTimeline(liveGpuHistory, data), [liveGpuHistory, data]);
  const markersByKey = useMemo(() => indexMarkersByKey(data.metricMarkers), [data.metricMarkers]);
  const tracks = useMemo(() => {
    let all: Track[] = [
      {
        id: "activity",
        name: "ACTIVITY",
        subtitle: "3 tracks",
        height: 32,
        kind: "group",
      },
    ];
    if (!closed.includes("activity")) {
      all.push({
        id: "foreground",
        name: "Foreground app",
        subtitle: "Window in focus",
        height: 34 + appearance.padding * 2,
        kind: "app",
      });
      if (expanded.includes("foreground"))
        all.push({
          id: "context",
          name: "Window context",
          subtitle: data.kind === "recorded" ? "Window titles" : "Files · URLs · projects",
          height: 24 + appearance.padding * 2,
          kind: "context",
        });
      all.push({
        id: "background",
        name: "Apps",
        subtitle: data.kind === "recorded" ? "Apps with desktop windows" : "Running applications",
        height: Math.max(20, presenceApps.length) + appearance.padding * 2,
        kind: "background",
      });
      if (expanded.includes("background"))
        for (const app of presenceApps)
          all.push({
            id: `bg-${app.id}`,
            name: app.name,
            appId: app.id,
            height: appearance.backgroundHeight,
            kind: "background",
          });
      all.push({
        id: "afk",
        name: "Idle / AFK",
        height: 18 + appearance.padding * 2,
        kind: "afk",
      });
    }
    all.push({
      id: "performance",
      name: "SYSTEM PERFORMANCE",
      subtitle: "System",
      height: 32,
      kind: "group",
    });
    if (!closed.includes("performance"))
      all.push(
        {
          id: "cpu",
          name: "CPU",
          subtitle: "0 – 100%",
          height: 70,
          kind: "metric",
          keys: ["cpu"],
        },
        {
          id: "ram",
          name: "Memory",
          subtitle: data.kind === "recorded" ? `0 – ${getMetricInfo(data,"ram").max.toFixed(1)} ${getMetricInfo(data,"ram").unit}` : "0 – 32 GB",
          height: 56,
          kind: "metric",
          keys: ["ram"],
        },
        {
          id: "gpu",
          name: "GPU",
          subtitle: "0 – 100%",
          height: 56,
          kind: "metric",
          keys: ["gpu"],
        },
        {
          id: "network",
          name: "Network",
          subtitle: data.kind === "recorded" ? "Receive ━ / Send ┄ · MiB/s" : "Receive ━ / Send ┄ · MB/s",
          height: 62,
          kind: "metric",
          keys: ["download", "upload"],
        },
        {
          id: "disk",
          name: "Disk",
          subtitle: data.kind === "recorded" ? "Read ━ / Write ┄ · MiB/s" : "Read ━ / Write ┄ · MB/s",
          height: 62,
          kind: "metric",
          keys: ["read", "write"],
        },
      );
    all.push({
      id: "sound",
      name: "AUDIO & MEDIA",
      subtitle: data.kind === "recorded" || data.metrics.some(sample => sample.values?.audioInput != null) ? "3 tracks" : "2 tracks",
      height: 32,
      kind: "group",
    });
    if (!closed.includes("sound"))
      all.push(
        ...(data.kind === "recorded" || data.metrics.some(sample => sample.values?.audioInput != null) ? [{ id: "audioInput", name: "Audio input", subtitle: "Microphone level · %", height: 44, kind: "metric" as const, keys: ["audioInput" as MetricKey] }] : []),
        {
          id: "audio",
          name: "Audio output",
          subtitle: "Output level · %",
          height: 44,
          kind: "metric",
          keys: ["audio"],
        },
        {
          id: "media",
          name: "Now playing",
          subtitle: "Media sessions",
          height: 24 + appearance.padding * 2,
          kind: "media",
        },
      );
    if (!closed.includes("performance")) {
      for (const track of data.metricTracks ?? []) {
        const gpuAdapterId = hasLiveGpu && track.id.startsWith("adapter:") ? track.id.slice("adapter:".length) : undefined;
        const row: Track = { ...track, kind: "metric", height: 56, liveGpuDetails: gpuAdapterId !== undefined };
        const index = track.after ? all.findIndex((r) => r.id === track.after) + 1 : all.findIndex((r) => r.id === "sound");
        all.splice(index > 0 ? index : all.length, 0, row);
        if (!expanded.includes(track.id)) continue;
        const parent = all.indexOf(row);
        if (gpuAdapterId !== undefined) {
          const keys = liveGpuTimeline.details.get(gpuAdapterId) ?? [];
          if (!keys.length) row.subtitle = "Live GPU engine readings unavailable";
          all.splice(parent + 1, 0, ...keys.map((key): Track => ({
            id: `${track.id}:live:${key}`, name: getMetricInfo(liveGpuTimeline.data, key).name,
            kind: "metric", keys: [key], height: 44, subtitle: "Live only", liveGpuMetric: true,
          })));
        } else if (track.details?.length) {
          all.splice(parent + 1, 0, ...track.details.map((key): Track => ({ id: `${track.id}:${key}`, name: getMetricInfo(data,key).name, keys: [key], kind: "metric", height: 44, subtitle: "0 – 100%" })));
        }
      }
    }
    const hasAdapterTracks = data.metricTracks?.some(track => track.keys.some(key => key.startsWith("gpu:")));
    if (data.metricGroups) {
      all = data.metricGroups.flatMap(group => [
        { id: group.id, name: group.name, subtitle: group.subtitle, height: 32, kind: "group" as const },
        ...(!closed.includes(group.id) ? group.tracks.map(track => ({ ...track, group: group.id, kind: "metric" as const, height: 62 })) : []),
      ]);
    }
    const visible = data.kind === "recorded" || hasAdapterTracks ? all.filter((track) => track.id !== "gpu") : all;
    let y = 32;
    return visible.filter(track => !isTrackHidden(track.id, hiddenSources)).map((track) => {
      const height = heights[track.id] ?? track.height;
      const row = { ...track, baseHeight: track.height, height, y };
      y += height;
      return row;
    });
  }, [closed, expanded, heights, data, appearance, presenceApps, hiddenSources, hasLiveGpu, liveGpuTimeline]);
  const totalHeight = tracks.reduce((s, t) => s + t.height, 32);
  const paintTop = Math.min(totalHeight - 1, Math.max(0, viewport.top - 64));
  const paintEnd = Math.min(totalHeight, Math.max(paintTop + 1, viewport.bottom + 64));
  const paintHeight = paintEnd - paintTop;
  const toggle = (id: string, group: boolean) =>
    (group ? setClosed : setExpanded)((previous) =>
      previous.includes(id)
        ? previous.filter((v) => v !== id)
        : [...previous, id],
    );

  useEffect(() => {
    if (cursor.current) cursor.current.style.display = "none";
    if (sampleDot.current) sampleDot.current.style.display = "none";
    if (tip.current) tip.current.style.display = "none";
  }, [view, activeMetric]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setHostWidth(entry.contentRect.width);
      setWidth(Math.max(100, entry.contentRect.width - LABEL));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [LABEL]);

  useEffect(() => {
    const scroller = host.current?.parentElement;
    if (!scroller) return;
    const frames = frameQueue();
    const measure = () => setViewport(previous => {
      const top = scroller.scrollTop, bottom = top + scroller.clientHeight;
      return previous.top === top && previous.bottom === bottom ? previous : { top, bottom };
    });
    const scroll = () => frames.schedule(measure);
    const observer = new ResizeObserver(scroll);
    observer.observe(scroller);
    scroller.addEventListener("scroll", scroll, { passive: true });
    measure();
    return () => { frames.clear(); observer.disconnect(); scroller.removeEventListener("scroll", scroll); };
  }, []);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => {
      const nextMarkerLabels: MarkerLabel[] = [];
      const scale = element.getBoundingClientRect().width / width || 1;
      const dpr = (window.devicePixelRatio || 1) * scale;
      const pixelWidth = Math.max(1, Math.round(width * dpr));
      const pixelHeight = Math.max(1, Math.round(paintHeight * dpr));
      if (element.width !== pixelWidth) element.width = pixelWidth;
      if (element.height !== pixelHeight) element.height = pixelHeight;
      const ctx = element.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, -paintTop * dpr);
      ctx.fillStyle = palette.background;
      ctx.fillRect(0, paintTop, width, paintHeight);
      const span = view.end - view.start;
      const x = (t: number) => ((t - view.start) / span) * width;
      const columns = Math.ceil(width);
      if (metricPixels.current?.totals.length !== columns) {
        metricPixels.current = { totals: new Float64Array(columns), weights: new Float64Array(columns) };
      }
      const buffers = metricPixels.current;
      const rect = (
        r: Range,
        y: number,
        h: number,
        color: string,
        text?: string,
      ) => {
        if (overlap(r, view) <= 0) return;
        const left = Math.max(0, x(r.start)),
          right = Math.min(width, x(r.end));
        ctx.fillStyle = color;
        ctx.fillRect(left, y, Math.max(1, right - left - 1), h);
        if (text && right - left > 48) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(left + 5, y, Math.max(0, right - left - 10), h);
          ctx.clip();
          ctx.fillStyle = palette.text ?? "#e3e9ed";
          ctx.font = '11px "Segoe UI", sans-serif';
          ctx.fillText(text, left + 9, y + h / 2 + 4);
          ctx.restore();
        }
      };
      const steps = [
        1,
        2,
        5,
        10,
        15,
        30,
        60,
        120,
        300,
        600,
        900,
        1800,
        3600,
        7200,
        14400,
        21600,
        43200,
        DAY,
        DAY * 2,
        DAY * 7,
        DAY * 14,
        DAY * 30,
        DAY * 60,
        DAY * 90,
        DAY * 180,
        DAY * 365,
      ];
      const step = steps.find((s) => s >= span / (width / 95)) ?? Math.ceil(span / Math.max(1, width / 95) / DAY) * DAY;
      ctx.font = '10px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      const gridLine = (time: number, color = palette.grid, top = 25) => {
        const px = Math.round(x(time)) + 0.5;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(px, Math.max(top, paintTop));
        ctx.lineTo(px, paintEnd);
        ctx.stroke();
      };
      const useDateTicks = calendarAxis && span >= 2 * DAY;
      const calendar = useDateTicks || showWeekDividers ? overviewCalendarTicks(data.epoch, view, width, timeZone) : null;
      const epoch = Date.parse(data.epoch);
      const calendarLabel = (time: number, includeWeekday: boolean) => {
        const date = new Date(epoch + time * 1000);
        return `${compactCalendarDate(date, timeZone)}${includeWeekday && shortWeekday ? ` ${shortWeekday.format(date)}` : ""}`;
      };
      let previousLabelRight = -Infinity;
      const labelTick = (time: number, label: string) => {
        const pixel = Math.round(x(time));
        let left = pixel + 6;
        if (calendarAxis) {
          const center = pixel + 0.5;
          const halfLabel = ctx.measureText(label).width / 2;
          left = center - halfLabel;
          const right = center + halfLabel;
          if (left < 0 || right > width || left < previousLabelRight + 8) return;
          previousLabelRight = right;
        }
        ctx.fillText(label, left, 20);
      };
      ctx.fillStyle = palette.muted ?? "#869197";
      if (useDateTicks && calendar) {
        for (const tick of calendar.ticks) gridLine(tick.time);
        for (const tick of calendar.labels) labelTick(tick.time, calendarLabel(tick.time, showAxisWeekdays));
      } else {
        const anchor = timeZone && data.kind === "recorded"
          ? (localDayStartMs(utcMsToDateKey(epoch + view.start * 1000, timeZone), timeZone) - epoch) / 1000 : 0;
        for (let time = anchor + Math.ceil((view.start - anchor) / step) * step; time < view.end; time += step) {
          gridLine(time);
          labelTick(time, step >= DAY ? dateLabel(time) : clock(time, step < 60));
        }
      }
      if (showWeekDividers && calendar) {
        for (const tick of calendar.ticks) {
          if (tick.week) gridLine(tick.time, "#a1a1aa55", 21);
        }
      }
      for (const row of tracks) {
        const { y, height } = row;
        if (y + height < paintTop || y > paintEnd) continue;
        const pad = Math.min(appearance.padding, Math.max(0, (height - 8) / 2));
        ctx.strokeStyle = palette.divider;
        ctx.beginPath();
        ctx.moveTo(0, y + height - 0.5);
        ctx.lineTo(width, y + height - 0.5);
        ctx.stroke();
        if (row.kind === "group") {
          ctx.fillStyle = palette.group;
          ctx.fillRect(0, y, width, height - 1);
          if (row.id === "performance") {
            for (const event of data.events.filter((e) => e.kind !== "sleep"))
              rect(
                event,
                y + 7,
                height - 14,
                palette.focus,
                event.kind === "compile" ? "Shader compile" : "Download",
              );
          }
          continue;
        }
        if (row.kind === "app" || row.kind === "context") {
          // At week scale, pixel buckets merge tiny switches into a dominant app.
          if (span > DAY * 2 && row.kind === "app") {
            for (let px = 0; px < width; px += 4) {
              const bucket = {
                start: view.start + (px / width) * span,
                end: view.start + (Math.min(width, px + 4) / width) * span,
              };
              let appId: string | undefined, best = 0;
              for (const interval of foreground.between(bucket)) {
                const covered = overlap(interval, bucket);
                if (covered > best) { best = covered; appId = interval.appId; }
              }
              if (appId) {
                ctx.fillStyle =
                  apps.get(appId)!.color +
                  (focus && focus !== appId && !focusIds?.includes(appId) ? "33" : "bb");
                ctx.fillRect(px, y + pad, 4, height - pad * 2);
              }
            }
          } else if (row.kind === "app") {
            for (const event of foreground.between(view)) {
              const app = apps.get(event.appId)!;
              ctx.globalAlpha = focus && focus !== app.id && !focusIds?.includes(app.id) ? 0.22 : 1;
              const label =
                appearance.durationLabels &&
                x(event.end) - x(event.start) > 130
                  ? `${app.name} · ${duration(event.end - event.start)}`
                  : app.name;
              rect(event, y + pad, height - pad * 2, app.color + "99", label);
              ctx.fillStyle = app.color;
              ctx.fillRect(
                Math.max(0, x(event.start)),
                y + pad,
                Math.max(
                  1,
                  Math.min(width, x(event.end)) -
                    Math.max(0, x(event.start)) -
                    1,
                ),
                2,
              );
              ctx.globalAlpha = 1;
            }
          } else {
            for (const event of activity.between(view)) {
              const app = apps.get(event.appId)!;
              ctx.globalAlpha = focus && focus !== app.id && !focusIds?.includes(app.id) ? 0.22 : 1;
              for (const context of event.contexts)
                  rect(
                    context,
                    y + pad,
                    height - pad * 2,
                    app.color +
                      Math.round((appearance.contextOpacity / 100) * 255)
                        .toString(16)
                        .padStart(2, "0"),
                    context.title,
                  );
              ctx.globalAlpha = 1;
            }
          }
        }
        if (row.kind === "background") {
          const barHeight = Math.max(1, Math.min(5, height - pad * 2));
          if (row.appId)
            for (const lifetime of presence.get(row.appId)?.between(view) ?? [])
              rect(
                lifetime,
                y + (height - barHeight) / 2,
                barHeight,
                apps.get(row.appId)!.color + "99",
              );
          else {
            const stripe = (height - pad * 2) / Math.max(1, presenceApps.length);
            presenceApps.forEach((app, index) => {
              const top = y + pad + index * stripe;
              ctx.globalAlpha = focus && focus !== app.id && !focusIds?.includes(app.id) ? 0.25 : 1;
              for (const lifetime of presence.get(app.id)?.between(view) ?? [])
                rect(lifetime, top, Math.min(stripe, Math.max(1, stripe - 1)), app.color + "bd");
              ctx.globalAlpha = 1;
            });
          }
        }
        if (row.kind === "afk")
          for (const event of idle.between(view))
            rect(event, y + pad, height - pad * 2, "#bba16d77", "AFK");
        if (row.kind === "media")
          for (const event of media.between(view)) {
            const paused = event.state === "paused";
            const barHeight = paused ? Math.min(4, height - pad * 2) : height - pad * 2;
            rect(
              event,
              paused ? y + height - pad - barHeight : y + pad,
              barHeight,
              paused ? "#6da67f44" : "#6da67f66",
              paused ? undefined : `♫  ${event.title} · ${event.artist}`,
            );
          }
        if (row.kind === "metric") {
          const metricData = row.liveGpuMetric ? liveGpuTimeline.data : data;
          const top = y + Math.max(3, pad), bottom = y + height - Math.max(2, pad), h = bottom - top;
          for (const [keyIndex, key] of row.keys!.entries()) {
            // One time-weighted value per pixel; the fill and outline use the same curve.
            const { totals, weights } = buffers;
            totals.fill(0);
            weights.fill(0);
            let gapWeights: Float64Array | undefined;
            let firstPixel = columns, lastPixel = -1;
            for (const sample of metricSamples(metricData, key, view)) {
              const value = sample.values?.[key];
              const end = sampleEnd(sample, metricData.samplePeriod);
              if (end <= view.start || value == null || !Number.isFinite(value)) continue;
              const startX = Math.max(0, x(sample.time)), endX = Math.min(width, x(end));
              if (!(startX < endX)) continue;
              const left = Math.floor(startX), right = Math.ceil(endX) - 1;
              firstPixel = Math.min(firstPixel, left);
              lastPixel = Math.max(lastPixel, right);
              if (sample.gapEstimate && !gapWeights) {
                gapWeights = buffers.gapWeights ??= new Float64Array(columns);
                gapWeights.fill(0);
              }
              for (let px = left; px <= right; px++) {
                const weight = Math.min(px + 1, endX) - Math.max(px, startX);
                const displayed=sample.interpolation?metricDisplayMean(sample,key,
                  Math.max(sample.time,view.start+px/width*span),Math.min(end,view.start+(px+1)/width*span))??value:value;
                totals[px] += displayed * weight;
                weights[px] += weight;
                if (sample.gapEstimate) gapWeights![px] += weight;
              }
            }
            if (lastPixel < 0) continue;
            const info = getMetricInfo(metricData, key);
            ctx.strokeStyle = info.color;
            ctx.lineWidth = 1;
            ctx.setLineDash(key === "write" || key === "upload" || key.endsWith(":shared") || key === "charging" ? [5, 4] : []);
            // Peaks remain in exact statistics; no second envelope protrudes above the outline.
            const outline = new Path2D(), area = new Path2D();
            let first = 0, last = -2, lastY = bottom;
            const finishRun = () => {
              if (last < 0) return;
              outline.lineTo(last + 1, lastY);
              area.lineTo(last + 1, lastY);
              area.lineTo(last + 1, bottom);
              area.lineTo(first, bottom);
              area.closePath();
            };
            for (let px = firstPixel; px <= lastPixel; px++) {
              if (!weights[px]) continue;
              const py = bottom - Math.max(0, Math.min(1, totals[px] / weights[px] / info.max)) * h;
              if (px !== last + 1) {
                finishRun();
                first = px;
                outline.moveTo(px, py);
                area.moveTo(px, py);
              } else {
                outline.lineTo(px, py);
                area.lineTo(px, py);
              }
              last = px; lastY = py;
            }
            finishRun();
            ctx.fillStyle = info.color + (keyIndex ? "10" : "16");
            if (gapWeights) {
              const recorded = new Path2D(), estimated = new Path2D();
              let first = firstPixel;
              let dimmed = gapWeights[firstPixel] > weights[firstPixel] / 2;
              // Clip the same outline at opacity changes to keep its joins continuous.
              for (let px = firstPixel + 1; px <= lastPixel + 1; px++) {
                const nextDimmed = px <= lastPixel && gapWeights[px] > weights[px] / 2;
                if (px <= lastPixel && nextDimmed === dimmed) continue;
                (dimmed ? estimated : recorded).rect(first, top - 1, px - first, h + 2);
                first = px;
                dimmed = nextDimmed;
              }
              for (const [mask, opacity] of [[recorded, 1], [estimated, GAP_ESTIMATE_OPACITY]] as const) {
                ctx.save();
                ctx.clip(mask);
                ctx.globalAlpha *= opacity;
                ctx.fill(area);
                ctx.stroke(outline);
                ctx.restore();
              }
            } else {
              ctx.fill(area);
              ctx.stroke(outline);
            }
            ctx.setLineDash([]);
          }
          const scale = getMetricInfo(metricData, row.keys![0]);
          ctx.font = '9px "Segoe UI", "Microsoft YaHei UI", sans-serif';
          ctx.textAlign = "right";
          ctx.fillStyle = palette.muted ?? "#839198";
          const scaleLabel=scale.boolean ? t("Yes / No") : `${Number(scale.max.toFixed(2))} ${scale.unit}`;
          ctx.fillText(scaleLabel, width - 7, y + 13);
          ctx.textAlign = "left";
          const visibleMarkers = row.liveGpuMetric || !row.keys?.length
            ? emptyMarkers
            : markersInRange(markersByKey, row.keys, view.start, view.end);
          let lastFailurePx = -1;
          for (const marker of visibleMarkers) {
            const px = x(marker.time);
            if (marker.kind === "failure") {
              const tickX = Math.round(px);
              if (tickX === lastFailurePx) continue;
              lastFailurePx = tickX;
              const tickTop = y + height - Math.min(10, Math.max(6, Math.round(height * 0.16)));
              ctx.strokeStyle = "#e05c5c";
              ctx.lineWidth = 1.5;
              ctx.setLineDash([]);
              ctx.beginPath(); ctx.moveTo(tickX + 0.5, tickTop); ctx.lineTo(tickX + 0.5, y + height - 2); ctx.stroke();
              ctx.lineWidth = 1;
              continue;
            }
            ctx.strokeStyle = marker.kind === "estimated" ? "#a1d0c577" : marker.icon ? markerColors[marker.icon] : marker.kind === "confirmed" ? "#c4c4cf" : "#d4ab72";
            ctx.setLineDash(marker.kind === "estimated" ? [2, 5] : marker.kind === "confirmed" ? [2, 3] : [6, 4]);
            ctx.beginPath(); ctx.moveTo(px, y + 3); ctx.lineTo(px, y + height - 3); ctx.stroke();
            ctx.setLineDash([]);
          }
          const labeledMarkers = visibleMarkers.filter(marker => marker.kind !== "estimated" && marker.kind !== "failure");
          if (labeledMarkers.length) {
            ctx.font = '11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
            const labels = placeMarkerLabels(labeledMarkers.map(marker => ({
              id: marker.id,
              x: x(marker.time),
              iconWidth: marker.icon ? markerIconSize : undefined,
              width: marker.icon && compactMarkerLabels ? markerIconSize
                : Math.ceil(ctx.measureText(marker.label).width) + (marker.icon ? markerIconSize + 4 : 0),
            })), width, Math.ceil(ctx.measureText(scaleLabel).width) + 10);
            for (const label of labels) {
              const marker = labeledMarkers.find(item => item.id === label.id)!;
              nextMarkerLabels.push({
                marker, rowId: row.id, x: label.x, y: y + 2, width: label.width,
                iconOnly: Boolean(marker.icon && compactMarkerLabels) || label.iconOnly,
              });
            }
          }
        }
      }

      setMarkerLabels(previous => {
        if (previous.length !== nextMarkerLabels.length) return nextMarkerLabels;
        for (let i = 0; i < previous.length; i++) {
          const a = previous[i], b = nextMarkerLabels[i];
          if (a.marker.id !== b.marker.id || a.rowId !== b.rowId || a.iconOnly !== b.iconOnly ||
            Math.round(a.x) !== Math.round(b.x) || a.y !== b.y) return nextMarkerLabels;
        }
        return previous;
      });
    };
    draw();
    window.addEventListener("resize", draw);
    return () => {
      window.removeEventListener("resize", draw);
    };
  }, [data, liveGpuTimeline, markersByKey, view, tracks, width, paintTop, paintHeight, paintEnd, focus, focusIds, appearance, palette, duration, clock, dateLabel, apps, presenceApps, presence, foreground, activity, idle, media, compactMarkerLabels, calendarAxis, timeZone, showWeekDividers, showAxisWeekdays, shortWeekday]);

  useEffect(() => {
    const element = surface.current!;
    const frames = frameQueue();
    let pending: Range | null = null;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { onView, data } = state.current;
      const view = pending ?? state.current.view;
      const rect = element.getBoundingClientRect();
      const anchor = view.start + ((e.clientX - rect.left) / rect.width) * (view.end - view.start);
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const delta = ((e.deltaX || e.deltaY) / rect.width) * (view.end - view.start);
        pending = clampRange({ start: view.start + delta, end: view.end + delta }, data.bounds);
      } else pending = zoomRange(view, Math.exp(Math.max(-150, Math.min(150, e.deltaY)) * 0.004), anchor, data.bounds);
      frames.schedule(() => { const next = pending!; pending = null; state.current.view = next; onView(next); });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => { frames.clear(); element.removeEventListener("wheel", wheel); };
  }, []);

  function inspect(clientX: number, clientY: number) {
    const rect = surface.current!.getBoundingClientRect();
    const px = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const time = view.start + (px / rect.width) * (view.end - view.start);
    const localX = px * width / rect.width;
    const localY = (clientY - rect.top) * totalHeight / rect.height;
    const row = tracks.find(
      (t) => localY >= t.y && localY < t.y + t.height,
    );
    const event = activity.at(time);
    const originMs = Date.parse(data.epoch);
    const nowMs = Date.now();
    const dateWithWeekday = (seconds: number) => {
      const day = shortWeekday ? ` ${shortWeekday.format(new Date(originMs + seconds * 1000))}` : "";
      return `${dateLabel(seconds)}${day}`;
    };
    const formatMetricTiming = (seconds: number) => {
      const targetMs = originMs + seconds * 1000;
      const d = new Date(targetMs);
      const dayPart = slashDate ? slashDate.format(d) : dateLabel(seconds);
      const weekPart = shortWeekday ? ` ${shortWeekday.format(d)}` : "";
      const timePart = clock(seconds, false);
      const relPart = showRelativeTime ? ` · ${relativeTime(targetMs, nowMs, locale)}` : "";
      return `${dayPart}${weekPart} ${timePart}${relPart}`;
    };
    if (tip.current) tip.current.style.display = "none";
    if (sampleDot.current) sampleDot.current.style.display = "none";
    if (cursor.current) {
      cursor.current.style.display = "block";
      cursor.current.style.left = `${LABEL + localX}px`;
      cursor.current.dataset.time = `${dateWithWeekday(time)} · ${clock(time, true)}`;
    }
    if (tip.current && !drag.current && row && row.kind !== "group") {
      let title = row.appId ? row.name : t(row.name);
      let executable = "";
      const tooltipDate = (seconds: number) => {
        if (data.kind !== "recorded") return `10.${8 + Math.floor(seconds / DAY)}`;
        const date = new Date(Date.parse(data.epoch) + seconds * 1000);
        return `${date.getMonth() + 1}.${date.getDate()}`;
      };
      let timing = `${clock(time, true)} · ${tooltipDate(time)}`;
      let lines = "";
      const intervalTiming = (interval: Range) =>
        `${compactDuration(interval.end - interval.start)} · ${clock(interval.start, true)} — ${clock(interval.end, true)} · ${tooltipDate(interval.start)}${tooltipDate(interval.end) !== tooltipDate(interval.start) ? ` — ${tooltipDate(interval.end)}` : ""}`;
      if ((row.kind === "app" || row.kind === "context") && event) {
        const app = apps.get(event.appId)!;
        const context = event.contexts.find(
          (c) => c.start <= time && c.end > time,
        );
        const interval = row.kind === "context" ? context ?? event
          : foreground.at(time) ?? event;
        title = app.name;
        executable = app.exe;
        timing = intervalTiming(interval);
        lines = [...new Set([event.windowTitle, context?.value].filter(Boolean))].join("\n");
      } else if (row.keys) {
        const metricData = row.liveGpuMetric ? liveGpuTimeline.data : data;
        const key = row.keys[0];
        const sample = metricSampleAt(metricData, time, key);
        if (sampleDot.current && sample && !sample.gapEstimate && !drag.current) {
          const endKey = sample.interpolation?.endValues[key];
          const useEnd = sample.interpolation !== undefined && endKey !== undefined && Number.isFinite(endKey)
            && Math.abs(sample.interpolation.endTime - time) < Math.abs(sample.time - time);
          const dotTime = useEnd ? sample.interpolation!.endTime : sample.time;
          const dotValue = useEnd ? endKey! : metricAt(metricData, sample.time, key);
          if (dotTime >= view.start && dotTime <= view.end && dotValue !== null && Number.isFinite(dotValue)) {
            const pad = Math.min(appearance.padding, Math.max(0, (row.height - 8) / 2));
            const top = row.y + Math.max(3, pad), bottom = row.y + row.height - Math.max(2, pad), h = bottom - top;
            const info = getMetricInfo(metricData, key);
            const dotX = ((dotTime - view.start) / (view.end - view.start)) * width;
            const dotY = bottom - Math.max(0, Math.min(1, dotValue / info.max)) * h;
            sampleDot.current.style.display = "block";
            sampleDot.current.style.left = `${LABEL + dotX}px`;
            sampleDot.current.style.top = `${dotY}px`;
            sampleDot.current.style.backgroundColor = info.color;
          }
        }
        if (formatMetricSample) timing = formatMetricTiming(sample && !sample.estimated && !sample.interpolation ? sample.time : time);
        lines +=
          "\n" +
          row.keys
            .map((metricKey, idx) => {
              if (formatMetricSample) return formatMetricSample(metricKey, idx === 0 ? sample : metricSampleAt(metricData, time, metricKey));
              const info = getMetricInfo(metricData, metricKey), value = idx === 0 ? sample?.values?.[metricKey] ?? null : metricAt(metricData, time, metricKey);
              return `${t(info.name)}: ${value != null ? (info.boolean ? metricData.detailLevel ? `${(value*100).toFixed(0)}%` : t(value ? "Yes" : "No") : value.toFixed(2) + " " + info.unit) : t("No sample · asleep / capture gap")}`;
            })
            .join("\n");
        const spanSeconds = view.end - view.start;
        const hitSeconds = (6 / Math.max(1, rect.width)) * spanSeconds;
        const candidateMarkers = row.liveGpuMetric
          ? emptyMarkers
          : markersInRange(markersByKey, row.keys, Math.max(view.start, time - hitSeconds), Math.min(view.end, time + hitSeconds));
        const labeledHits = markerLabels
          .filter(label => label.rowId === row.id
            && localY >= label.y && localY <= label.y + 16 && localX >= label.x && localX <= label.x + label.width)
          .map(label => label.marker);
        const nearby = labeledHits.length
          ? [...new Map([...labeledHits, ...candidateMarkers].map(m => [m.id, m])).values()]
          : candidateMarkers;
        if(nearby.length===1 && !sample) {
          const [marker]=nearby;
          timing=formatMetricTiming(marker.time);
          lines=marker.detail ? `${marker.label}\n${marker.detail}` : marker.label;
        } else if(nearby.length) {
          const limit = 6;
          const items = nearby.slice(0, limit).map(marker => {
            const text = marker.detail ? `${marker.label} · ${marker.detail}` : marker.label;
            return `${text} · ${dateLabel(marker.time)} ${clock(marker.time, false)}`;
          });
          if (nearby.length > limit) items.push(`另有 ${nearby.length - limit} 条记录`);
          const events = items.join("\n");
          lines = sample ? `${lines}\n${events}` : events;
        }
      }
      else if (row.kind === "media") {
        const event = media.at(time);
        if (event) { timing = intervalTiming(event); title = t(event.state === "paused" ? "Paused" : "Now playing"); }
        lines += event
          ? `\n${event.title}\n${event.artist}\n${apps.get(event.appId)?.name} · ${t(event.state)}`
          : "\n" + t("No media session");
      } else if (row.kind === "afk") {
        const event = idle.at(time);
        if (event) timing = intervalTiming(event);
        lines +=
          "\n" +
          (event?.reason ?? t("Not idle"));
      }
      else if (row.kind === "background") {
        // In the overview, resolve the stripe under the pointer; expanded rows have their own app ID.
        const stripe = (row.height - appearance.padding * 2) / Math.max(1, presenceApps.length);
        const offset = localY - row.y - appearance.padding;
        const appId = row.appId ?? (offset >= 0 && offset < row.height - appearance.padding * 2
          ? presenceApps[Math.floor(offset / stripe)]?.id : undefined);
        const app = appId ? apps.get(appId) : undefined;
        const interval = appId ? presence.get(appId)?.at(time) : undefined;
        if (!app || !interval) return { time, event, row };
        title = app.name;
        executable = app.exe;
        timing = intervalTiming(interval);
      }
      else lines += "\n" + t("No foreground activity");
      if (data.detailLevel && !row.liveGpuMetric) timing = t("Aggregated display · Zoom in for precise intervals. Statistics use original records.");
      const heading = document.createElement("div");
      heading.className = "tx-tooltip-heading";
      const name = document.createElement("strong");
      name.textContent = title;
      heading.append(name);
      if (executable) {
        const exe = document.createElement("span");
        exe.className = "tx-tooltip-exe";
        exe.textContent = executable;
        heading.append(exe);
      }
      const timestamp = document.createElement("div");
      timestamp.className = "tx-tooltip-time";
      timestamp.textContent = timing;
      tip.current.replaceChildren(heading, timestamp);
      if (lines.trim()) {
        const details = document.createElement("div");
        details.textContent = lines.trim();
        tip.current.append(details);
      }
      tip.current.style.display = "block";
      tip.current.style.left = `${Math.max(8, Math.min(window.innerWidth - tip.current.offsetWidth - 8, clientX + 14))}px`;
      tip.current.style.top = `${Math.max(8, Math.min(window.innerHeight - tip.current.offsetHeight - 8, clientY - 12))}px`;
    }
    return { time, event, row };
  }
  function movePointer(clientX: number, clientY: number) {
    const current = drag.current;
    if (current) {
      if (Math.abs(clientX - current.x) > 3) current.moved = true;
      if (!current.moved) return;
      const delta =
        ((clientX - current.x) / surface.current!.getBoundingClientRect().width) *
        (current.view.end - current.view.start);
      if (current.pan)
        onView(
          clampRange(
            {
              start: current.view.start - delta,
              end: current.view.end - delta,
            },
            data.bounds,
          ),
        );
      else {
        const end = Math.max(
          data.bounds.start,
          Math.min(data.bounds.end, current.time + delta),
        );
        if (Math.abs(end - current.time) < 0.001) return;
        onSelect({
          start: Math.min(current.time, end),
          end: Math.max(current.time, end),
        });
      }
    } else inspect(clientX, clientY);
  }

  const resolveReorderTarget = (dragState: ReorderDrag, clientY: number) => {
    const hostRect = host.current?.getBoundingClientRect();
    if (!hostRect) return { targetIndex: null as number | null, indicatorY: null as number | null };
    const localY = (clientY - hostRect.top) * totalHeight / hostRect.height;
    const items = dragState.kind === "group"
      ? (data.metricGroups ?? []).map((group) => {
          const groupRows = tracks.filter((t) => t.id === group.id || t.group === group.id);
          const first = groupRows[0];
          const last = groupRows[groupRows.length - 1];
          return first && last ? { id: group.id, startY: first.y, endY: last.y + last.height } : null;
        }).filter((item): item is { id: string; startY: number; endY: number } => item !== null)
      : tracks.filter((t) => t.group === dragState.groupId).map((t) => ({ id: t.id, startY: t.y, endY: t.y + t.height }));
    const fromIndex = items.findIndex((item) => item.id === dragState.rowId);
    if (fromIndex < 0 || items.length < 2) return { targetIndex: null, indicatorY: null };
    let slot = items.length;
    for (let i = 0; i < items.length; i++) {
      if (localY < (items[i].startY + items[i].endY) / 2) {
        slot = i;
        break;
      }
    }
    if (slot === fromIndex || slot === fromIndex + 1) return { targetIndex: null, indicatorY: null };
    const indicatorY = slot === items.length ? items[items.length - 1].endY : items[slot].startY;
    return { targetIndex: slot, indicatorY };
  };

  const headers = useMemo(() => <div className="tx-track-headers" style={{ position: "absolute", top: 0, left: 0, width: LABEL, height: totalHeight }}>
        <div className="tx-axis-label">
          {t("TRACKS")}{" "}<span>UTC+08:00</span>
        </div>
        {tracks.map((row) => {
          const expandable = row.kind === "group" || row.id === "foreground" || row.id === "background" || row.liveGpuDetails || !!row.details?.length;
          const action = renderTrackAction?.(row);
          const canReorder = Boolean(data.metricGroups) && (
            (row.kind === "group" && onReorderMetricGroups) ||
            (row.kind === "metric" && row.group && onReorderMetricTracks)
          );
          const isDragging = reorder?.active && reorder.rowId === row.id;
          return (
          <div
            key={row.id}
            className={`tx-track-label ${row.kind === "group" ? "tx-group" : ""}${action ? " tx-track-label-with-action" : ""} ${activeMetric && row.keys?.includes(activeMetric) ? "tx-metric-active" : ""}${canReorder ? " tx-track-reorderable" : ""}${isDragging ? " tx-track-dragging" : ""}`}
            style={{ top: row.y, height: row.height }}
            onPointerDown={canReorder ? (e) => {
              if (e.button !== 0) return;
              if ((e.target as Element).closest(".tx-track-resize, .tx-track-action")) return;
              const next: ReorderDrag = {
                kind: row.kind === "group" ? "group" : "metric",
                rowId: row.id,
                groupId: row.group,
                startX: e.clientX,
                startY: e.clientY,
                active: false,
                targetIndex: null,
                indicatorY: null,
              };
              reorderRef.current = next;
            } : undefined}
            onPointerMove={canReorder ? (e) => {
              const current = reorderRef.current;
              if (!current || current.rowId !== row.id) return;
              if (!current.active) {
                if (Math.hypot(e.clientX - current.startX, e.clientY - current.startY) < 5) return;
                current.active = true;
                e.currentTarget.setPointerCapture(e.pointerId);
              }
              const target = resolveReorderTarget(current, e.clientY);
              current.targetIndex = target.targetIndex;
              current.indicatorY = target.indicatorY;
              setReorder({ ...current });
            } : undefined}
            onPointerUp={canReorder ? (e) => {
              const current = reorderRef.current;
              if (!current || current.rowId !== row.id) return;
              if (current.active) {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
                suppressClickRef.current = true;
                setTimeout(() => { suppressClickRef.current = false; }, 0);
                if (current.targetIndex !== null) {
                  if (current.kind === "group" && onReorderMetricGroups) {
                    const ids = (data.metricGroups ?? []).map((g) => g.id);
                    const fromIndex = ids.indexOf(current.rowId);
                    if (fromIndex >= 0) {
                      const next = ids.filter((id) => id !== current.rowId);
                      const insertAt = current.targetIndex > fromIndex ? current.targetIndex - 1 : current.targetIndex;
                      next.splice(Math.max(0, Math.min(next.length, insertAt)), 0, current.rowId);
                      onReorderMetricGroups(next);
                    }
                  } else if (current.kind === "metric" && current.groupId && onReorderMetricTracks) {
                    const group = (data.metricGroups ?? []).find((g) => g.id === current.groupId);
                    if (group) {
                      const ids = group.tracks.map((t) => t.id);
                      const fromIndex = ids.indexOf(current.rowId);
                      if (fromIndex >= 0) {
                        const next = ids.filter((id) => id !== current.rowId);
                        const insertAt = current.targetIndex > fromIndex ? current.targetIndex - 1 : current.targetIndex;
                        next.splice(Math.max(0, Math.min(next.length, insertAt)), 0, current.rowId);
                        onReorderMetricTracks(current.groupId, next);
                      }
                    }
                  }
                }
              }
              reorderRef.current = null;
              setReorder(null);
            } : undefined}
            onPointerCancel={canReorder ? () => {
              reorderRef.current = null;
              setReorder(null);
            } : undefined}
          >
            <button
              aria-pressed={row.keys && onMetricFocus ? activeMetric !== undefined && row.keys.includes(activeMetric) : undefined}
              onClick={() => {
                if (suppressClickRef.current) return;
                row.keys && onMetricFocus ? onMetricFocus(row.keys[0]) : expandable
                  ? toggle(row.id, row.kind === "group")
                  : setHeights((h) => {
                      const next = { ...h };
                      if (row.height > row.baseHeight!) delete next[row.id];
                      else next[row.id] = 110;
                      return next;
                    });
              }}
              aria-expanded={
                row.kind === "group"
                  ? !closed.includes(row.id)
                  : (row.keys && onMetricFocus) || !expandable ? undefined : expanded.includes(row.id)
              }
            >
              {row.kind === "group" ? (
                closed.includes(row.id) ? (
                  <ChevronRight size={12} />
                ) : (
                  <ChevronDown size={12} />
                )
              ) : expandable ? (
                expanded.includes(row.id) ? (
                  <ChevronDown size={12} />
                ) : (
                  <ChevronRight size={12} />
                )
              ) : (
                <i
                  style={{
                    background: row.keys
                      ? getMetricInfo(row.liveGpuMetric ? liveGpuTimeline.data : data,row.keys[0]).color
                      : ((row.appId ? apps.get(row.appId)?.color : undefined) ??
                        "#78868c"),
                  }}
                />
              )}
              {renderTrackLabel ? renderTrackLabel(row) : <span>
                {row.appId ? row.name : t(row.name)}
                {row.id === "background" && presenceCount > presenceApps.length && <span className="tx-apps-overflow">{t("{count} more", { count: presenceCount - presenceApps.length })}</span>}
                {row.subtitle && row.height >= 38 && (
                  <small>{t(row.subtitle)}</small>
                )}
              </span>}
            </button>
            {action && <div className="tx-track-action">{action}</div>}
            {row.kind !== "group" && (
              <div
                className="tx-track-resize"
                role="separator"
                aria-label={t("Resize {track}", { track: row.appId ? row.name : t(row.name) })}
                aria-orientation="horizontal"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    setHeights((h) => ({
                      ...h,
                      [row.id]: Math.max(
                        row.appId ? 14 : 24,
                        Math.min(
                          180,
                          row.height + (e.key === "ArrowDown" ? 10 : -10),
                        ),
                      ),
                    }));
                  }
                }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  e.currentTarget.dataset.start = `${e.clientY}`;
                  e.currentTarget.dataset.height = `${row.height}`;
                }}
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  // React clears currentTarget after dispatch; snapshot before the updater.
                  const height = Math.max(
                    row.appId ? 14 : 24,
                    Math.min(
                      180,
                      Number(e.currentTarget.dataset.height) +
                        (e.clientY - Number(e.currentTarget.dataset.start)) /
                          (host.current!.getBoundingClientRect().width / host.current!.offsetWidth),
                    ),
                  );
                  setHeights((h) => ({
                    ...h,
                    [row.id]: height,
                  }));
                }}
              >
                <GripHorizontal size={12} />
              </div>
            )}
          </div>
        ); })}
        {reorder?.active && reorder.indicatorY !== null && (
          <div className="tx-drop-indicator" style={{ top: reorder.indicatorY - 1 }} aria-hidden="true" />
        )}
  </div>, [LABEL, totalHeight, tracks, closed, expanded, activeMetric, reorder, data, apps, presenceApps, presenceCount, liveGpuTimeline.data, renderTrackLabel, renderTrackAction, onMetricFocus, onReorderMetricGroups, onReorderMetricTracks, t]);
  return (
    <div className="tx-timeline-scroll">
      <div ref={host} className="tx-timeline" style={{ height: totalHeight, "--track-label-width": `${LABEL}px` } as CSSProperties}>
        {renderTrackHeaders ? renderTrackHeaders(headers) : headers}
        <div className="tx-label-width-resizer" role="separator" tabIndex={0} aria-orientation="vertical"
          aria-label={t("Track label width")} title={t("Drag to resize track labels · Double-click to reset")}
          aria-valuemin={128} aria-valuemax={maximumLabelWidth} aria-valuenow={LABEL}
          style={{ left: LABEL }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !host.current) return;
            event.preventDefault();
            labelDrag.current = { x: event.clientX, width: LABEL, scale: host.current.getBoundingClientRect().width / host.current.offsetWidth, lastWidth: LABEL };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (labelDrag.current) {
              const next = Math.round(Math.max(128, Math.min(maximumLabelWidth, labelDrag.current.width + (event.clientX - labelDrag.current.x) / labelDrag.current.scale)));
              labelDrag.current.lastWidth = next;
              setLabelWidth(next);
            }
          }}
          onPointerUp={(event) => {
            const committed = labelDrag.current?.lastWidth;
            labelDrag.current = null;
            event.currentTarget.releasePointerCapture(event.pointerId);
            if (committed !== undefined) onLabelWidthChange?.(committed);
          }}
          onLostPointerCapture={() => { labelDrag.current = null; }}
          onDoubleClick={() => { setLabelWidth(initialLabelWidth); onLabelWidthChange?.(initialLabelWidth); }}
          onKeyDown={(event) => {
            const next = event.key === "ArrowLeft" ? LABEL - 8 : event.key === "ArrowRight" ? LABEL + 8 : event.key === "Home" ? 128 : event.key === "End" ? maximumLabelWidth : null;
            if (next !== null) {
              event.preventDefault();
              const clamped = Math.round(Math.max(128, Math.min(maximumLabelWidth, next)));
              setLabelWidth(clamped);
              onLabelWidthChange?.(clamped);
            }
          }} />
        <div
          ref={surface}
          className="tx-timeline-surface"
          role="group"
          style={{
            marginLeft: LABEL,
            width,
            height: totalHeight,
            cursor: mode === "pan" ? "grab" : "crosshair",
          }}
          tabIndex={0}
          aria-label={t("Interactive timeline. Scroll to zoom, Shift-scroll to pan. Drag to select; Alt-drag to pan. Arrow keys pan; plus and minus zoom; Escape clears selection.")}
          onKeyDown={(e) => {
            const span = view.end - view.start;
            if (
              ["ArrowLeft", "ArrowRight", "+", "=", "-", "Escape"].includes(
                e.key,
              )
            )
              e.preventDefault();
            if (e.key === "Escape") onSelect(null);
            if (["+", "=", "-"].includes(e.key))
              onView(
                zoomRange(
                  view,
                  e.key === "-" ? 1.5 : 1 / 1.5,
                  (view.start + view.end) / 2,
                  data.bounds,
                ),
              );
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              const delta = span * (e.key === "ArrowLeft" ? -0.15 : 0.15);
              onView(
                clampRange(
                  { start: view.start + delta, end: view.end + delta },
                  data.bounds,
                ),
              );
            }
          }}
          onPointerDown={(e) => {
            pointerFrames.clear();
            if (e.button !== 0 && e.button !== 1) return;
            e.preventDefault();
            e.currentTarget.focus();
            e.currentTarget.setPointerCapture(e.pointerId);
            const rect = e.currentTarget.getBoundingClientRect();
            if ((e.clientY - rect.top) * totalHeight / rect.height < 32 && e.button === 0) {
              onSelect(null);
              if (tip.current) tip.current.style.display = "none";
              return;
            }
            const result = inspect(e.clientX, e.clientY);
            drag.current = {
              x: e.clientX,
              time: result.time,
              view,
              pan: mode === "pan" || e.altKey || e.button === 1,
              moved: false,
            };
            if (tip.current) tip.current.style.display = "none";
          }}
          onPointerMove={(e) => {
            const { clientX, clientY } = e;
            pointerFrames.schedule(() => movePointer(clientX, clientY));
          }}
          onPointerUp={(e) => {
            pointerFrames.flush();
            if (drag.current) movePointer(e.clientX, e.clientY);
            const current = drag.current;
            drag.current = null;
            if (current && !current.moved) {
              const result = inspect(e.clientX, e.clientY);
              if (
                result.event &&
                (result.row?.kind === "app" || result.row?.kind === "context")
              )
                onFocus(
                  focus === result.event.appId ? null : result.event.appId,
                );
            }
          }}
          onPointerCancel={() => {
            pointerFrames.clear();
            drag.current = null;
          }}
          onPointerLeave={() => {
            if (!drag.current) pointerFrames.clear();
            if (cursor.current) cursor.current.style.display = "none";
            if (sampleDot.current) sampleDot.current.style.display = "none";
            if (tip.current) tip.current.style.display = "none";
          }}
        >
          <canvas ref={canvas} aria-hidden="true" style={{ top: paintTop, width, height: paintHeight }} />
        </div>
        {markerLabels.map(({ marker, rowId, x, y, iconOnly }) => {
          const Icon = marker.icon && markerIcons[marker.icon];
          return <span key={`${rowId}:${marker.id}`} aria-hidden="true" className="tx-metric-marker-label"
            style={{ left: LABEL + Math.round(x), top: y, color: palette.muted ?? "#a1a1aa" }}>
            {Icon && <Icon size={markerIconSize} color={markerColors[marker.icon!]} />}
            {!iconOnly && marker.label}
          </span>;
        })}
        {selection && overlap(selection, view) > 0 && <div className="tx-selection-overlay" style={{
          left: LABEL + Math.max(0, (selection.start - view.start) / (view.end - view.start) * width),
          width: Math.min(width, (selection.end - view.start) / (view.end - view.start) * width) - Math.max(0, (selection.start - view.start) / (view.end - view.start) * width),
          height: totalHeight - 32,
          color: palette.selection,
          backgroundColor: `${palette.selection}12`,
          borderLeftWidth: selection.start >= view.start ? 1 : 0,
          borderRightWidth: selection.end <= view.end ? 1 : 0,
        }}><span>{duration(selection.end - selection.start)}</span></div>}
        {appearance.currentTime && <CurrentTimeLine epoch={data.epoch} view={view} labelWidth={LABEL} width={width} />}
        <div ref={sampleDot} className="tx-sample-dot" aria-hidden="true" />
        <div ref={cursor} className="tx-hover-cursor" />
        {typeof document !== "undefined" &&
          createPortal(<div ref={tip} className="tx-tooltip" />, document.body)}
      </div>
    </div>
  );
}
