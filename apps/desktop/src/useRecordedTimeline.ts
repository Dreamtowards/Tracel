import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchTimelineAnalysis,
  fetchTimelineOverview,
  fetchTimelineView,
  nativeClient,
  type TimelineOverviewResponse,
} from "./native";
import { dayRange, localDate } from "./recordedTimeline";
import type { GpuDisplayOptions } from "./gpuNames";
import { clampRange, type MetricKey, type Range } from "@tracel/timeline/model";
import {
  overviewContext,
  type HistoryControls,
  type HistoryPreview,
} from "@tracel/timeline/history";
import { constrainOverviewRange } from "@tracel/timeline/overview";
import { adaptTimelineAnalysis, adaptTimelineView } from "./timelineViewAdapter";

const sameRange = (a: Range, b: Range) => a.start === b.start && a.end === b.end;
const seconds = (r: { startMs: number; endMs: number }): Range => ({
  start: r.startMs / 1000,
  end: r.endMs / 1000,
});
const today = (timeZone: string) => dayRange(localDate(new Date(), timeZone), timeZone);
const initialView = (): Range => ({
  start: Date.now() / 1000 - 3600,
  end: Date.now() / 1000 + 120,
});

function isLiveContinuation(previous: Range | null, next: Range, nowMs = Date.now()) {
  return (
    !!previous &&
    next.end * 1000 > nowMs - 6000 &&
    Math.abs(next.end - next.start - (previous.end - previous.start)) < 0.001 &&
    next.start >= previous.start &&
    next.start - previous.start <= 6
  );
}

export function useRecordedTimeline(
  visible: boolean,
  timeZone: string,
  { simplifyGpuNames, showSoftwareGpus }: GpuDisplayOptions = {},
) {
  const [earliestAtMs, setEarliestAtMs] = useState<number | null>(null);
  const [bounds, setBounds] = useState<Range>(() => ({
    start: 0,
    end: today(timeZone).endMs / 1000,
  }));
  const [view, setView] = useState<Range>(initialView);
  const [selection, setSelection] = useState<Range | null>(null);
  const [capture, setCapture] = useState(
    () =>
      adaptTimelineView(
        {
          detailLevel: "raw",
          maxSampleSpanMs: 6000,
          firstAtMs: null,
          lastAtMs: null,
          apps: [],
          gpuTracks: [],
          hasBattery: false,
          hasPower: false,
          hasAudioInput: false,
          metricMaxima: { ramGib: 1, netMibs: 32, diskMibs: 160, gpuMemGib: {} },
          metrics: [],
          foreground: [],
          background: [],
          afk: [],
          media: [],
          analysis: {
            apps: [],
            metrics: {},
            activeSec: 0,
            foregroundSec: 0,
            afkSec: 0,
            switches: 0,
            media: [],
          },
        },
        { start: 0, end: today(timeZone).endMs / 1000 },
        today(timeZone).startMs,
      ).capture,
  );
  const [analysis, setAnalysis] = useState<HistoryControls["analysis"]>();
  const [error, setError] = useState("");
  const [overviewError, setOverviewError] = useState("");
  const [loading, setLoading] = useState(false);

  const [requested, setRequested] = useState(view);
  const [overviewNavigation, setOverviewNavigation] = useState<Range | null>(null);
  const overviewRange = useMemo(
    () => overviewContext(view, bounds, overviewNavigation),
    [view, bounds, overviewNavigation],
  );
  const [previewRequest, setPreviewRequest] = useState(overviewRange);
  const [preview, setPreview] = useState<HistoryPreview>();

  useEffect(() => {
    const timer = setTimeout(() => setPreviewRequest(overviewRange), 120);
    return () => clearTimeout(timer);
  }, [overviewRange]);

  useEffect(() => {
    const timer = setTimeout(() => setRequested(view), 80);
    return () => clearTimeout(timer);
  }, [view]);

  const selected = useRef(selection);
  selected.current = selection;
  const captureRef = useRef(capture);
  captureRef.current = capture;
  const viewAnalysis = useRef<HistoryControls["analysis"]>(undefined);
  const lastPublished = useRef<Range | null>(null);
  const pendingPreview = useRef<Promise<TimelineOverviewResponse> | null>(null);

  const updateBounds = useCallback(() => {
    const next = { start: 0, end: today(timeZone).endMs / 1000 };
    setBounds((previous) => (sameRange(previous, next) ? previous : next));
  }, [timeZone]);

  useEffect(() => {
    updateBounds();
  }, [updateBounds]);

  useEffect(() => {
    if (!nativeClient || !visible) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        await pendingPreview.current?.catch(() => {});
        if (!active) return;
        const startMs = Math.max(0, Math.floor(previewRequest.start * 1000));
        const endMs = Math.max(startMs + 1, Math.ceil(previewRequest.end * 1000));
        const query = fetchTimelineOverview(startMs, endMs);
        pendingPreview.current = query;
        const overview = await query.finally(() => {
          if (pendingPreview.current === query) pendingPreview.current = null;
        });
        if (!active) return;
        setPreview({ range: previewRequest, cpu: overview.cpu });
        setOverviewError("");
        setEarliestAtMs(overview.firstAtMs);
        updateBounds();
      } catch (reason) {
        if (active) setOverviewError(String(reason));
      } finally {
        if (active) timer = setTimeout(poll, 30000);
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [previewRequest, visible, updateBounds]);

  useEffect(() => {
    if (!nativeClient || !visible) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let hasPublished = false;
    const span = requested.end - requested.start;

    const run = async () => {
      const showSpinner = !hasPublished && !isLiveContinuation(lastPublished.current, requested);
      const loadingTimer = showSpinner ? setTimeout(() => {
        if (active) setLoading(true);
      }, 150) : undefined;
      setError("");
      try {
        const nowMs = Date.now();
        const startMs = Math.max(0, Math.floor(requested.start * 1000));
        const endMs = Math.max(startMs + 1, Math.ceil(requested.end * 1000));
        const response = await fetchTimelineView({
          startMs,
          endMs,
          pixelWidth: 1600,
          nowMs,
          simplifyGpuNames: simplifyGpuNames !== false,
          showSoftwareGpus: showSoftwareGpus === true,
        });
        if (!active) return;
        if (response.firstAtMs !== null) setEarliestAtMs(response.firstAtMs);
        const { capture: nextCapture, analysis: nextAnalysis } = adaptTimelineView(
          response,
          bounds,
          today(timeZone).startMs,
          nowMs,
        );
        setCapture(nextCapture);
        lastPublished.current = requested;
        hasPublished = true;
        viewAnalysis.current = {
          range: requested,
          stats: nextAnalysis,
          pending: false,
        };
        if (!selected.current) {
          setAnalysis(viewAnalysis.current);
        }
      } catch (reason) {
        if (active) setError(String(reason));
      } finally {
        if (loadingTimer) clearTimeout(loadingTimer);
        if (active) {
          setLoading(false);
          if (requested.end * 1000 > Date.now() - 6000) {
            timer = setTimeout(run, span > 6 * 3600 ? 15000 : 2000);
          }
        }
      }
    };

    void run();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [requested, bounds, visible, timeZone, simplifyGpuNames, showSoftwareGpus]);

  useEffect(() => {
    if (!selection) {
      if (viewAnalysis.current) setAnalysis(viewAnalysis.current);
      return;
    }
    if (!nativeClient || !visible) return;
    let active = true;
    setAnalysis((previous) => (previous ? { ...previous, pending: true } : previous));
    const timer = setTimeout(async () => {
      try {
        const startMs = Math.max(0, Math.floor(selection.start * 1000));
        const endMs = Math.max(startMs + 1, Math.ceil(selection.end * 1000));
        const response = await fetchTimelineAnalysis({
          startMs,
          endMs,
          nowMs: Date.now(),
          simplifyGpuNames: simplifyGpuNames !== false,
          showSoftwareGpus: showSoftwareGpus === true,
        });
        if (!active) return;
        const extraKeys = Object.keys(
          captureRef.current.metricOverrides ?? {},
        ) as MetricKey[];
        setAnalysis({
          range: selection,
          stats: adaptTimelineAnalysis(response, extraKeys),
          pending: false,
        });
      } catch (reason) {
        if (active) setError(String(reason));
      }
    }, 100);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [selection, visible, simplifyGpuNames, showSoftwareGpus]);

  const onView = useCallback(
    (next: Range) => {
      setOverviewNavigation(null);
      setView((previous) =>
        sameRange(previous, next) ? previous : clampRange(next, bounds),
      );
    },
    [bounds],
  );

  const onOverviewView = useCallback(
    (next: Range, context: Range) => {
      setOverviewNavigation(context);
      setView((previous) =>
        sameRange(previous, next) ? previous : clampRange(next, bounds),
      );
    },
    [bounds],
  );

  const onOverviewBoundsChange = useCallback(
    (context: Range) => {
      setOverviewNavigation(constrainOverviewRange(context, view, bounds));
    },
    [view, bounds],
  );

  const changeDay = useCallback(
    (next: string) => {
      setOverviewNavigation(null);
      setSelection(null);
      setView(
        next === localDate(new Date(), timeZone)
          ? initialView()
          : seconds(dayRange(next, timeZone)),
      );
    },
    [timeZone],
  );

  const max = localDate(new Date(), timeZone);
  const min =
    earliestAtMs === null ? max : localDate(new Date(earliestAtMs), timeZone);
  const visibleDay = localDate(new Date(Math.ceil(view.end * 1000) - 1), timeZone);
  const day = visibleDay < min ? min : visibleDay > max ? max : visibleDay;
  const history: HistoryControls = {
    view,
    onView,
    onOverviewView,
    onOverviewBoundsChange,
    selection,
    onSelection: setSelection,
    overviewRange,
    preview,
    loading,
    progress: "",
    analysis,
  };
  return {
    capture,
    error: error || overviewError,
    loading,
    history,
    calendar: { value: day, min, max, onChange: changeDay },
  };
}
