import { useI18n } from "@tracel/timeline";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarSidebar } from "./CalendarSidebar";
import { CalendarToolbar } from "./CalendarToolbar";
import { ConflictDialog } from "./ConflictDialog";
import { EventEditorDialog, type EventEditorInitial } from "./EventEditorDialog";
import type { EventAnchorRect } from "./EventFields";
import { EventQuickPopover, type QuickDraftOverride } from "./EventQuickPopover";
import { GoogleConnectDialog } from "./GoogleConnectDialog";
import { TaskQuickPopover } from "./TaskQuickPopover";
import { defaultEventCalendar } from "./editorCalendars";
import type {
  BootstrapPayload,
  CalendarBackend,
  CalendarDraft,
  CalendarEvent,
  CalendarPatch,
  CalendarSource,
  CalendarTaskMeta,
  CalendarTaskOverlay,
  ConflictResolution,
  EditScope,
  EventCardStyle,
  EventDraft,
  EventPatch,
  ExpandedEventInstance,
} from "./model";
import { adjustPatchForAllScope, expandEventsForRange } from "./recurrence";
import { createTasksCalendarSource, mergeTasksAndEventInstances } from "./taskOverlay";
import {
  collectEventTagStats,
  eventHasTag,
  toggleEventTitleStrike,
} from "./eventAnnotations";
import { RecurrenceScopeDialog } from "./RecurrenceScopeDialog";
import { CalendarPrivacy } from "./CalendarPrivacy";
import { DEFAULT_PRIVACY, PRIVACY_MODES, privateCalendarText, type PrivacyPreferences } from "./privacy";
import {
  DEFAULT_EVENT_LIGHTNESS,
  DEFAULT_EVENT_SATURATION,
  DEFAULT_HOUR_HEIGHT,
  addDaysToDateKey,
  clampHourHeight,
  clampVisibleDays,
  getVisibleDateKeys,
  getZonedParts,
  localDayEndMs,
  localDayStartMs,
  parseDateKey,
  todayDateKey,
  zonedPartsToUtcMs,
} from "./time";
import { TimeGrid } from "./TimeGrid";
import { TimeZonePicker } from "./TimeZonePicker";
import { useViewerTimeZone } from "./useViewerTimeZone";
import { readCalendarPosition, saveCalendarPosition, type CalendarViewPosition } from "./viewPosition";
import "./calendar.css";

const VIEW_PREF_KEY = "tracel.calendar.view";
const DAYS_PREF_KEY = "tracel.calendar.days";
const SIDEBAR_PREF_KEY = "tracel.calendar.sidebar";
const SIDEBAR_OVERLAY_WIDTH = 800;
const WEEKNUM_PREF_KEY = "tracel.calendar.showWeekNumber";
const HOUR_HEIGHT_PREF_KEY = "tracel.calendar.hourHeight";
const TIME_FORMAT_PREF_KEY = "tracel.calendar.use24Hour";
const EVENT_STYLE_PREF_KEY = "tracel.calendar.eventStyle";
const EVENT_SATURATION_PREF_KEY = "tracel.calendar.eventSaturation";
const EVENT_LIGHTNESS_PREF_KEY = "tracel.calendar.eventLightness";
const PRIVACY_PREF_KEY = "tracel.calendar.privacy";
const DEFAULT_EVENT_CALENDAR_PREF_KEY = "tracel.calendar.defaultEventCalendarId";
const SHOW_TASKS_PREF_KEY = "tracel.calendar.showTasks";
const TASK_DURATIONS_PREF_KEY = "tracel.calendar.taskDurations";
const EVENT_CACHE_PAD_MS = 28 * 86_400_000;
const EVENT_CACHE_MARGIN_MS = 3 * 86_400_000;

const EMPTY_BOOTSTRAP: BootstrapPayload = {
  accounts: [],
  calendars: [],
  sync: {
    pendingOutboxCount: 0,
    conflictCount: 0,
    syncing: false,
    lastError: null,
    lastSyncedAtMs: null,
  },
  oauthConfigured: false,
  oauthClientIdHint: null,
  oauthSource: null,
  oauthHasCustomConfig: false,
};

type PendingScopedAction =
  | {
      kind: "edit";
      eventId: string;
      patch: EventPatch;
      occStartMs: number | null;
      occStartDate: string | null;
    }
  | {
      kind: "delete";
      eventId: string;
      occStartMs: number | null;
      occStartDate: string | null;
    };

function readPref<T>(key: string, fallback: T, parse: (raw: string) => T): T {
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(key);
    return raw ? parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function readPrivacy(): PrivacyPreferences {
  return readPref(PRIVACY_PREF_KEY, DEFAULT_PRIVACY, (raw) => {
    const saved = JSON.parse(raw) as PrivacyPreferences;
    return {
      mode: PRIVACY_MODES.includes(saved.mode) ? saved.mode : "off",
      preserveLeading: [0, 1, 2].includes(saved.preserveLeading) ? saved.preserveLeading : 1,
    };
  });
}

function readDefaultEventCalendarId(): string | null {
  return readPref<string | null>(DEFAULT_EVENT_CALENDAR_PREF_KEY, null, (id) => id);
}

function readTaskDurations(): Record<string, number> {
  return readPref<Record<string, number>>(TASK_DURATIONS_PREF_KEY, {}, (raw) => {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 15 && v <= 720) {
          out[k] = Math.round(v);
        }
      }
      return out;
    } catch {
      return {};
    }
  });
}

export default function CalendarView({
  backend,
  tasks = [],
  onToggleTaskStatus,
  onUpdateTask,
  onDeleteTask,
  onOpenTasks,
}: {
  backend: CalendarBackend;
  tasks?: readonly CalendarTaskOverlay[];
  onToggleTaskStatus?: (taskId: string, completed: boolean) => Promise<void>;
  onUpdateTask?: (
    taskId: string,
    patch: { title?: string; notes?: string | null; dueDate?: string | null; dueTime?: string | null },
  ) => Promise<void>;
  onDeleteTask?: (taskId: string) => Promise<void>;
  onOpenTasks?: () => void;
}) {
  const { t } = useI18n();
  const displayTimeZone = useViewerTimeZone();
  const { viewerTz } = displayTimeZone;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const todayKey = useMemo(() => todayDateKey(nowMs, viewerTz), [nowMs, viewerTz]);

  const [visibleDays, setVisibleDays] = useState<number>(() =>
    readPref(DAYS_PREF_KEY, 7, (r) => {
      const n = Number(r);
      if (Number.isFinite(n)) return clampVisibleDays(n);
      return 7;
    }),
  );
  // Migrate legacy binary view pref if days key was never stored.
  useEffect(() => {
    try {
      if (typeof localStorage === "undefined") return;
      if (localStorage.getItem(DAYS_PREF_KEY) == null && localStorage.getItem(VIEW_PREF_KEY) === "day") {
        setVisibleDays(1);
        localStorage.setItem(DAYS_PREF_KEY, "1");
      }
    } catch {
      // ignore
    }
  }, []);
  const [showWeekNumber, setShowWeekNumber] = useState<boolean>(() =>
    readPref(WEEKNUM_PREF_KEY, true, (r) => r !== "false"),
  );
  const [hourHeight, setHourHeight] = useState<number>(() =>
    readPref(HOUR_HEIGHT_PREF_KEY, DEFAULT_HOUR_HEIGHT, (r) => clampHourHeight(Number(r))),
  );
  const [use24Hour, setUse24Hour] = useState<boolean>(() =>
    readPref(TIME_FORMAT_PREF_KEY, true, (r) => r !== "false"),
  );
  const [eventStyle, setEventStyle] = useState<EventCardStyle>(() =>
    readPref(EVENT_STYLE_PREF_KEY, "solid", (r) => (r === "tinted" ? "tinted" : "solid")),
  );
  const [eventSaturation, setEventSaturation] = useState<number>(() =>
    readPref(EVENT_SATURATION_PREF_KEY, DEFAULT_EVENT_SATURATION, (r) => {
      const n = Number(r);
      return Number.isFinite(n) ? Math.max(0, Math.min(150, Math.round(n))) : DEFAULT_EVENT_SATURATION;
    }),
  );
  const [eventLightness, setEventLightness] = useState<number>(() =>
    readPref(EVENT_LIGHTNESS_PREF_KEY, DEFAULT_EVENT_LIGHTNESS, (r) => {
      const n = Number(r);
      return Number.isFinite(n) ? Math.max(30, Math.min(130, Math.round(n))) : DEFAULT_EVENT_LIGHTNESS;
    }),
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    readPref(SIDEBAR_PREF_KEY, true, (r) => r !== "false"),
  );
  const [showTasks, setShowTasks] = useState<boolean>(() =>
    readPref(SHOW_TASKS_PREF_KEY, true, (r) => r !== "false"),
  );
  const [taskDurationsRecord, setTaskDurationsRecord] = useState<Record<string, number>>(readTaskDurations);
  const taskDurations = useMemo(() => new Map(Object.entries(taskDurationsRecord)), [taskDurationsRecord]);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [taskPopover, setTaskPopover] = useState<{
    taskId: string;
    dueTimeOverride?: string | null;
    durationMs?: number;
    linkedEvent?: CalendarTaskMeta["linkedEvent"];
    anchorRect: EventAnchorRect;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [sidebarAsOverlay, setSidebarAsOverlay] = useState(false);
  const [sidebarOverlayOpen, setSidebarOverlayOpen] = useState(false);
  const sidebarVisible = sidebarAsOverlay ? sidebarOverlayOpen : sidebarOpen;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const updateSidebarLayout = (width: number) => {
      const overlay = width < SIDEBAR_OVERLAY_WIDTH;
      setSidebarAsOverlay(overlay);
      if (!overlay) setSidebarOverlayOpen(false);
    };
    updateSidebarLayout(root.clientWidth);
    const observer = new ResizeObserver(([entry]) => updateSidebarLayout(entry.contentRect.width));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const [privacy, setPrivacy] = useState(readPrivacy);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.storageArea === localStorage && event.key === PRIVACY_PREF_KEY) setPrivacy(readPrivacy());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const setPrivacyAndPersist = (next: PrivacyPreferences) => {
    setPrivacy(next);
    try {
      localStorage.setItem(PRIVACY_PREF_KEY, JSON.stringify(next));
    } catch {
      // Keep the preference in memory if browser storage is unavailable.
    }
  };
  const [initialPosition] = useState(readCalendarPosition);
  const [anchorDateKey, setAnchorDateKey] = useState<string>(() => initialPosition?.anchorDateKey ?? todayDateKey(Date.now(), viewerTz));
  const [alignWeek, setAlignWeek] = useState<boolean>(() => initialPosition?.alignWeek ?? true);
  const positionRef = useRef<CalendarViewPosition>({ anchorDateKey, alignWeek, scrollMinute: initialPosition?.scrollMinute ?? null });
  positionRef.current.anchorDateKey = anchorDateKey;
  positionRef.current.alignWeek = alignWeek;
  const handleScrollPosition = useCallback((minute: number) => {
    positionRef.current.scrollMinute = minute;
  }, []);
  useEffect(() => {
    const savePosition = () => saveCalendarPosition(positionRef.current);
    window.addEventListener("pagehide", savePosition);
    return () => {
      window.removeEventListener("pagehide", savePosition);
      savePosition();
    };
  }, []);

  const [bootstrap, setBootstrap] = useState<BootstrapPayload>(EMPTY_BOOTSTRAP);
  const [defaultEventCalendarId, setDefaultEventCalendarId] = useState(readDefaultEventCalendarId);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === DEFAULT_EVENT_CALENDAR_PREF_KEY || event.key === null)) {
        setDefaultEventCalendarId(readDefaultEventCalendarId());
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const setDefaultEventCalendarIdAndPersist = useCallback((nextId: string | null) => {
    setDefaultEventCalendarId(nextId);
    try {
      if (nextId) {
        localStorage.setItem(DEFAULT_EVENT_CALENDAR_PREF_KEY, nextId);
      } else {
        localStorage.removeItem(DEFAULT_EVENT_CALENDAR_PREF_KEY);
      }
    } catch {
      // Keep the preference in memory if browser storage is unavailable.
    }
  }, []);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [conflicts, setConflicts] = useState<CalendarEvent[]>([]);
  const [errorBanner, setErrorBanner] = useState<string>("");
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );

  const [editorInitial, setEditorInitial] = useState<EventEditorInitial | null>(null);
  const [quickPopover, setQuickPopover] = useState<{
    instance: ExpandedEventInstance;
    anchorRect: EventAnchorRect;
  } | null>(null);
  const [creation, setCreation] = useState<{
    initial: EventDraft & { startDate: string; endDate: string };
    preview: EventDraft;
    calendar: CalendarSource;
    anchorRect: EventAnchorRect;
    expanded: boolean;
    movedTimeRange?: { startMs: number; endMs: number };
  } | null>(null);
  const [savingCreation, setSavingCreation] = useState(false);
  const [pendingScoped, setPendingScoped] = useState<PendingScopedAction | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [savingSyncUploadDelay, setSavingSyncUploadDelay] = useState(false);

  const visibleDateKeys = useMemo(
    () => getVisibleDateKeys(anchorDateKey, visibleDays, 1, alignWeek),
    [anchorDateKey, visibleDays, alignWeek],
  );
  const renderDateKeys = useMemo(() => {
    if (visibleDateKeys.length === 0) return visibleDateKeys;
    const first = visibleDateKeys[0]!;
    const last = visibleDateKeys[visibleDateKeys.length - 1]!;
    return [addDaysToDateKey(first, -1), ...visibleDateKeys, addDaysToDateKey(last, 1)];
  }, [visibleDateKeys]);
  const firstVisibleKeyRef = useRef<string>(visibleDateKeys[0] ?? anchorDateKey);
  firstVisibleKeyRef.current = visibleDateKeys[0] ?? anchorDateKey;

  const queryRange = useMemo(() => {
    const first = visibleDateKeys[0] ?? anchorDateKey;
    const last = visibleDateKeys[visibleDateKeys.length - 1] ?? anchorDateKey;
    const startMs = localDayStartMs(addDaysToDateKey(first, -1), viewerTz);
    const endMs = localDayEndMs(addDaysToDateKey(last, 1), viewerTz);
    return { startMs, endMs };
  }, [visibleDateKeys, anchorDateKey, viewerTz]);

  const queryRangeRef = useRef(queryRange);
  queryRangeRef.current = queryRange;
  const loadedRangeRef = useRef<{ startMs: number; endMs: number } | null>(null);
  const eventsReqIdRef = useRef(0);

  const fetchBootstrap = useCallback(async () => {
    try {
      const boot = await backend.bootstrap();
      setBootstrap(boot);
      if (boot.sync.conflictCount > 0) {
        const list = await backend.listConflicts();
        setConflicts(list);
      } else {
        setConflicts([]);
      }
    } catch (err) {
      setErrorBanner(String(err));
    }
  }, [backend]);

  const changeSyncUploadDelay = async (seconds: number) => {
    if (!backend.setSyncUploadDelay || savingSyncUploadDelay) return;
    setSavingSyncUploadDelay(true);
    try {
      await backend.setSyncUploadDelay(seconds);
      await fetchBootstrap();
    } catch (error) {
      setErrorBanner(String(error));
    } finally {
      setSavingSyncUploadDelay(false);
    }
  };

  const fetchEvents = useCallback(
    async (startMs: number, endMs: number) => {
      const reqId = ++eventsReqIdRef.current;
      try {
        const evs = await backend.listEvents(startMs, endMs);
        if (reqId !== eventsReqIdRef.current) return;
        loadedRangeRef.current = { startMs, endMs };
        setEvents(evs);
      } catch (err) {
        if (reqId === eventsReqIdRef.current) {
          setErrorBanner(String(err));
        }
      }
    },
    [backend],
  );

  const refreshAll = useCallback(async () => {
    const { startMs, endMs } = queryRangeRef.current;
    await Promise.all([
      fetchBootstrap(),
      fetchEvents(startMs - EVENT_CACHE_PAD_MS, endMs + EVENT_CACHE_PAD_MS),
    ]);
  }, [fetchBootstrap, fetchEvents]);

  const refreshAllRef = useRef(refreshAll);
  refreshAllRef.current = refreshAll;

  useEffect(() => {
    loadedRangeRef.current = null;
    void refreshAllRef.current();
    const unsub = backend.subscribe?.(() => {
      void refreshAllRef.current();
    });
    return () => unsub?.();
  }, [backend]);

  useEffect(() => {
    const loaded = loadedRangeRef.current;
    if (
      loaded &&
      loaded.startMs <= queryRange.startMs - EVENT_CACHE_MARGIN_MS &&
      loaded.endMs >= queryRange.endMs + EVENT_CACHE_MARGIN_MS
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchEvents(
        queryRange.startMs - EVENT_CACHE_PAD_MS,
        queryRange.endMs + EVENT_CACHE_PAD_MS,
      );
    }, 120);
    return () => window.clearTimeout(timer);
  }, [queryRange.startMs, queryRange.endMs, fetchEvents]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void backend.notifyOnline();
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [backend]);

  const setVisibleDaysAndPersist = useCallback((next: number) => {
    const clamped = clampVisibleDays(next);
    setVisibleDays(clamped);
    if (clamped === 7) setAlignWeek(true);
    try {
      localStorage.setItem(DAYS_PREF_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const handlePanDays = useCallback((deltaDays: number) => {
    if (!deltaDays) return;
    const nextFirst = addDaysToDateKey(firstVisibleKeyRef.current, deltaDays);
    firstVisibleKeyRef.current = nextFirst;
    setAlignWeek(false);
    setAnchorDateKey(nextFirst);
  }, []);

  const setShowWeekNumberAndPersist = useCallback((next: boolean) => {
    setShowWeekNumber(next);
    try {
      localStorage.setItem(WEEKNUM_PREF_KEY, String(next));
    } catch {
      // ignore
    }
  }, []);

  const setHourHeightAndPersist = useCallback((next: number) => {
    const clamped = clampHourHeight(next);
    setHourHeight(clamped);
    try {
      localStorage.setItem(HOUR_HEIGHT_PREF_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const setUse24HourAndPersist = useCallback((next: boolean) => {
    setUse24Hour(next);
    try {
      localStorage.setItem(TIME_FORMAT_PREF_KEY, String(next));
    } catch {
      // ignore
    }
  }, []);

  const setEventStyleAndPersist = useCallback((next: EventCardStyle) => {
    setEventStyle(next);
    try {
      localStorage.setItem(EVENT_STYLE_PREF_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const setEventSaturationAndPersist = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(150, Math.round(next)));
    setEventSaturation(clamped);
    try {
      localStorage.setItem(EVENT_SATURATION_PREF_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const setEventLightnessAndPersist = useCallback((next: number) => {
    const clamped = Math.max(30, Math.min(130, Math.round(next)));
    setEventLightness(clamped);
    try {
      localStorage.setItem(EVENT_LIGHTNESS_PREF_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const toggleSidebar = () => {
    if (sidebarAsOverlay) {
      setSidebarOverlayOpen((prev) => !prev);
      return;
    }
    setSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_PREF_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const stepDays = visibleDays;
  const goPrev = () => setAnchorDateKey((k) => addDaysToDateKey(k, -stepDays));
  const goNext = () => setAnchorDateKey((k) => addDaysToDateKey(k, stepDays));
  const goToday = () => {
    setAlignWeek(true);
    setAnchorDateKey(todayDateKey(Date.now(), viewerTz));
  };

  const defaultCalendar = useMemo(
    () => defaultEventCalendar(bootstrap.calendars, defaultEventCalendarId),
    [bootstrap.calendars, defaultEventCalendarId],
  );

  const openNewEventModal = useCallback(() => {
    if (savingCreation || !defaultCalendar) return;
    setCreation(null);
    setQuickPopover(null);
    const p = getZonedParts(Date.now(), viewerTz);
    const startHour = Math.min(22, Math.max(8, p.hour + 1));
    const parsed = parseDateKey(anchorDateKey);
    const startMs = zonedPartsToUtcMs(
      { year: parsed.year, month: parsed.month, day: parsed.day, hour: startHour, minute: 0, second: 0 },
      viewerTz,
    );
    const endMs = startMs + 3_600_000;
    setEditorInitial({
      mode: "create",
      calendarId: defaultCalendar.id,
      timezone: viewerTz,
      isAllDay: false,
      startMs,
      endMs,
      startDate: anchorDateKey,
      endDate: addDaysToDateKey(anchorDateKey, 1),
    });
  }, [anchorDateKey, defaultCalendar, viewerTz, savingCreation]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editorInitial || quickPopover || creation || pendingScoped || connectOpen || conflictsOpen) return;
      if (e.defaultPrevented) return;
      if (e.key === "Escape" && sidebarOverlayOpen) {
        setSidebarOverlayOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key >= "1" && e.key <= "9") {
        setVisibleDaysAndPersist(Number(e.key));
        return;
      }
      if (e.key === "w" || e.key === "W") setVisibleDaysAndPersist(7);
      else if (e.key === "d" || e.key === "D") setVisibleDaysAndPersist(1);
      else if (e.key === "t" || e.key === "T") {
        setAlignWeek(true);
        setAnchorDateKey(todayDateKey(Date.now(), viewerTz));
      }
      else if (e.key === "ArrowLeft") setAnchorDateKey((k) => addDaysToDateKey(k, -stepDays));
      else if (e.key === "ArrowRight") setAnchorDateKey((k) => addDaysToDateKey(k, stepDays));
      else if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        openNewEventModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editorInitial, quickPopover, creation, pendingScoped, connectOpen, conflictsOpen, sidebarOverlayOpen, openNewEventModal, setVisibleDaysAndPersist, stepDays, viewerTz]);

  const calendarsById = useMemo(
    () => new Map(bootstrap.calendars.map((c) => [c.id, c])),
    [bootstrap.calendars],
  );

  const eventInstances = useMemo(
    () =>
      expandEventsForRange(
        events,
        calendarsById,
        queryRange.startMs,
        queryRange.endMs,
        renderDateKeys,
      ),
    [events, calendarsById, queryRange.startMs, queryRange.endMs, renderDateKeys],
  );

  const tasksCalendarSource = useMemo(
    () => createTasksCalendarSource(t("Tasks"), viewerTz, showTasks, !onUpdateTask),
    [t, viewerTz, showTasks, onUpdateTask],
  );

  const availableTagStats = useMemo(() => collectEventTagStats(events), [events]);
  const availableTags = useMemo(
    () => availableTagStats.map((item) => item.tag),
    [availableTagStats],
  );

  useEffect(() => {
    if (
      selectedTag &&
      !availableTagStats.some((item) => item.tag.toLocaleLowerCase() === selectedTag.toLocaleLowerCase())
    ) {
      setSelectedTag(null);
    }
  }, [selectedTag, availableTagStats]);

  const instances = useMemo(() => {
    const merged =
      tasks.length === 0
        ? eventInstances
        : mergeTasksAndEventInstances(
            eventInstances,
            tasks,
            tasksCalendarSource,
            viewerTz,
            renderDateKeys,
            taskDurations,
          );
    if (!selectedTag) return merged;
    return merged.filter((inst) => !inst.taskMeta && eventHasTag(inst.event.description, selectedTag));
  }, [eventInstances, tasks, tasksCalendarSource, viewerTz, renderDateKeys, taskDurations, selectedTag]);

  const handleCreateCalendar = async (draft: CalendarDraft) => {
    setErrorBanner("");
    try {
      const created = await backend.createCalendar(draft);
      setBootstrap((prev) => ({
        ...prev,
        calendars: [...prev.calendars, created],
      }));
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handleUpdateCalendar = async (id: string, patch: CalendarPatch) => {
    setErrorBanner("");
    const prevBoot = bootstrap;
    setBootstrap((prev) => ({
      ...prev,
      calendars: prev.calendars.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
    try {
      const updated = await backend.updateCalendar(id, patch);
      setBootstrap((prev) => ({
        ...prev,
        calendars: prev.calendars.map((c) => (c.id === id ? updated : c)),
      }));
    } catch (err) {
      setBootstrap(prevBoot);
      setErrorBanner(String(err));
    }
  };

  const handleDeleteCalendar = async (id: string) => {
    setErrorBanner("");
    const prevBoot = bootstrap;
    const prevEvents = events;
    setBootstrap((prev) => ({
      ...prev,
      calendars: prev.calendars.filter((c) => c.id !== id),
    }));
    setEvents((prev) => prev.filter((e) => e.calendarId !== id));
    try {
      await backend.deleteCalendar(id);
    } catch (err) {
      setBootstrap(prevBoot);
      setEvents(prevEvents);
      setErrorBanner(String(err));
    }
  };

  const executeUpdate = async (
    eventId: string,
    patch: EventPatch,
    scope: EditScope,
    occStartMs: number | null,
    occStartDate: string | null,
  ) => {
    setErrorBanner("");
    const prevEvents = events;
    if (scope === "all") {
      setEvents((prev) =>
        prev.map((ev) =>
          ev.id === eventId
            ? {
                ...ev,
                ...patch,
                title: patch.title ?? ev.title,
                description: patch.description !== undefined ? patch.description : ev.description,
                location: patch.location !== undefined ? patch.location : ev.location,
                startDate: patch.startDate !== undefined ? patch.startDate : ev.startDate,
                endDate: patch.endDate !== undefined ? patch.endDate : ev.endDate,
                rrule: patch.rrule !== undefined ? patch.rrule : ev.rrule,
                colorOverride:
                  patch.colorOverride !== undefined ? patch.colorOverride : ev.colorOverride,
              }
            : ev,
        ),
      );
    }
    try {
      await backend.updateEvent(eventId, patch, scope, occStartMs, occStartDate);
      await refreshAll();
    } catch (err) {
      setEvents(prevEvents);
      setErrorBanner(String(err));
    }
  };

  const executeDelete = async (
    eventId: string,
    scope: EditScope,
    occStartMs: number | null,
    occStartDate: string | null,
  ) => {
    setErrorBanner("");
    const prevEvents = events;
    if (scope === "all") {
      setEvents((prev) =>
        prev.filter((ev) => ev.id !== eventId && ev.recurringEventId !== eventId),
      );
    }
    try {
      await backend.deleteEvent(eventId, scope, occStartMs, occStartDate);
      await refreshAll();
    } catch (err) {
      setEvents(prevEvents);
      setErrorBanner(String(err));
    }
  };

  const handleSaveEditor = async (
    draft: EventDraft,
    existing?: Extract<EventEditorInitial, { mode: "edit" }>,
  ) => {
    if (!existing) {
      if (savingCreation) return;
      setSavingCreation(true);
      setCreation((prev) => prev && { ...prev, preview: draft });
      setErrorBanner("");
      try {
        const created = await backend.createEvent(draft);
        setEvents((prev) => [...prev.filter((ev) => ev.id !== created.id), created]);
        setCreation(null);
        setEditorInitial(null);
        await refreshAll();
      } catch (err) {
        setErrorBanner(String(err));
      } finally {
        setSavingCreation(false);
      }
      return;
    }
    setEditorInitial(null);

    const patch: EventPatch = {
      calendarId: draft.calendarId,
      title: draft.title,
      description: draft.description ?? null,
      location: draft.location ?? null,
      isAllDay: draft.isAllDay,
      startMs: draft.startMs,
      endMs: draft.endMs,
      startDate: draft.startDate ?? null,
      endDate: draft.endDate ?? null,
      timezone: draft.timezone,
      rrule: draft.rrule ?? null,
      colorOverride: draft.colorOverride ?? null,
    };

    if (existing.event.rrule) {
      setPendingScoped({
        kind: "edit",
        eventId: existing.event.id,
        patch,
        occStartMs: existing.occurrenceOriginalStartMs,
        occStartDate: existing.occurrenceOriginalStartDate,
      });
      return;
    }

    await executeUpdate(
      existing.event.id,
      patch,
      "all",
      existing.occurrenceOriginalStartMs,
      existing.occurrenceOriginalStartDate,
    );
  };

  const handleDeleteEditor = async (
    existing: Extract<EventEditorInitial, { mode: "edit" }>,
  ) => {
    setEditorInitial(null);
    if (existing.event.rrule) {
      setPendingScoped({
        kind: "delete",
        eventId: existing.event.id,
        occStartMs: existing.occurrenceOriginalStartMs,
        occStartDate: existing.occurrenceOriginalStartDate,
      });
      return;
    }
    await executeDelete(
      existing.event.id,
      "all",
      existing.occurrenceOriginalStartMs,
      existing.occurrenceOriginalStartDate,
    );
  };

  const toEditInitial = useCallback(
    (
      inst: ExpandedEventInstance,
      draftOverride?: QuickDraftOverride,
    ): Extract<EventEditorInitial, { mode: "edit" }> => ({
      mode: "edit",
      event: inst.event,
      calendar: inst.calendar,
      isRecurringInstance: inst.isRecurringInstance,
      occurrenceOriginalStartMs: inst.occurrenceOriginalStartMs,
      occurrenceOriginalStartDate: inst.occurrenceOriginalStartDate,
      displayStartMs: inst.startMs,
      displayEndMs: inst.endMs,
      displayStartDate: inst.startDate,
      displayEndDate: inst.endDate,
      draftOverride,
    }),
    [],
  );

  const activeQuickPopover = useMemo(() => {
    if (!quickPopover) return null;
    const latest = instances.find((i) => i.instanceKey === quickPopover.instance.instanceKey);
    return latest ? { ...quickPopover, instance: latest } : null;
  }, [quickPopover, instances]);

  const activeTaskPopover = useMemo(() => {
    if (!taskPopover) return null;
    const found = tasks.find((tk) => tk.id === taskPopover.taskId);
    if (!found) return null;
    return {
      task: {
        ...found,
        dueTime: found.dueTime ?? taskPopover.dueTimeOverride ?? null,
      },
      durationMs: taskPopover.durationMs,
      linkedEvent: taskPopover.linkedEvent,
      anchorRect: taskPopover.anchorRect,
    };
  }, [taskPopover, tasks]);

  useEffect(() => {
    setQuickPopover(null);
    setTaskPopover(null);
    setCreation((prev) => prev?.expanded ? prev : null);
  }, [anchorDateKey, visibleDays]);

  const handleCreationDraftChange = useCallback((draft: EventDraft) => {
    setCreation((prev) => prev && { ...prev, preview: draft });
  }, []);

  const handleMoveCreation = useCallback((startMs: number, endMs: number, anchorRect: EventAnchorRect) => {
    const movedTimeRange = { startMs, endMs };
    setCreation((prev) => prev && {
      ...prev,
      preview: { ...prev.preview, ...movedTimeRange },
      movedTimeRange,
      anchorRect,
    });
  }, []);

  const closeCreation = () => {
    if (savingCreation) return;
    setCreation(null);
    setEditorInitial(null);
  };

  const handleMoveOrResize = (
    instance: ExpandedEventInstance,
    nextStartMs: number,
    nextEndMs: number,
  ) => {
    if (instance.taskMeta) {
      const nextDurationMins = Math.max(15, Math.min(720, Math.round((nextEndMs - nextStartMs) / 60_000)));
      if (!instance.taskMeta.linkedEvent) {
        setTaskDurationsRecord((prev) => {
          const next = { ...prev, [instance.taskMeta!.taskId]: nextDurationMins };
          try {
            localStorage.setItem(TASK_DURATIONS_PREF_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
      if (onUpdateTask && nextStartMs !== instance.startMs) {
        const parts = getZonedParts(nextStartMs, viewerTz);
        const nextDate = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
        const nextTime = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
        void onUpdateTask(instance.taskMeta.taskId, { dueDate: nextDate, dueTime: nextTime });
      }
      if (!instance.taskMeta.linkedEvent) return;
      const linked = instance.taskMeta.linkedEvent;
      const patch: EventPatch = { startMs: nextStartMs, endMs: nextEndMs };
      if (instance.event.rrule) {
        setPendingScoped({
          kind: "edit",
          eventId: linked.eventId,
          patch,
          occStartMs: linked.occurrenceOriginalStartMs,
          occStartDate: linked.occurrenceOriginalStartDate,
        });
        return;
      }
      void executeUpdate(
        linked.eventId,
        patch,
        "all",
        linked.occurrenceOriginalStartMs,
        linked.occurrenceOriginalStartDate,
      );
      return;
    }
    const patch: EventPatch = { startMs: nextStartMs, endMs: nextEndMs };
    if (instance.event.rrule) {
      setPendingScoped({
        kind: "edit",
        eventId: instance.event.id,
        patch,
        occStartMs: instance.occurrenceOriginalStartMs,
        occStartDate: instance.occurrenceOriginalStartDate,
      });
      return;
    }
    void executeUpdate(
      instance.event.id,
      patch,
      "all",
      instance.occurrenceOriginalStartMs,
      instance.occurrenceOriginalStartDate,
    );
  };

  const handleMoveOrResizeAllDay = (
    instance: ExpandedEventInstance,
    nextStartDate: string,
    nextEndDate: string,
  ) => {
    if (instance.calendar.readOnly) return;
    if (instance.taskMeta) {
      if (onUpdateTask && nextStartDate !== instance.taskMeta.dueDate) {
        void onUpdateTask(instance.taskMeta.taskId, { dueDate: nextStartDate, dueTime: null });
      }
      return;
    }
    const startMs = Date.parse(`${nextStartDate}T00:00:00Z`) - 14 * 3_600_000;
    const endMs = Date.parse(`${nextEndDate}T00:00:00Z`) + 14 * 3_600_000;
    const patch: EventPatch = {
      isAllDay: true,
      startMs,
      endMs,
      startDate: nextStartDate,
      endDate: nextEndDate,
    };
    if (instance.event.rrule) {
      setPendingScoped({
        kind: "edit",
        eventId: instance.event.id,
        patch,
        occStartMs: instance.occurrenceOriginalStartMs,
        occStartDate: instance.occurrenceOriginalStartDate,
      });
      return;
    }
    void executeUpdate(
      instance.event.id,
      patch,
      "all",
      instance.occurrenceOriginalStartMs,
      instance.occurrenceOriginalStartDate,
    );
  };

  const handleChangeEventColor = (instance: ExpandedEventInstance, color: string | null) => {
    if (instance.calendar.readOnly) return;
    const patch: EventPatch = { colorOverride: color };
    if (instance.event.rrule) {
      setPendingScoped({
        kind: "edit",
        eventId: instance.event.id,
        patch,
        occStartMs: instance.occurrenceOriginalStartMs,
        occStartDate: instance.occurrenceOriginalStartDate,
      });
      return;
    }
    void executeUpdate(
      instance.event.id,
      patch,
      "all",
      instance.occurrenceOriginalStartMs,
      instance.occurrenceOriginalStartDate,
    );
  };

  const handleToggleStrike = (instance: ExpandedEventInstance, explicitNextTitle?: string) => {
    if (instance.calendar.readOnly || instance.taskMeta) return;
    const nextTitle = explicitNextTitle ?? toggleEventTitleStrike(instance.event.title);
    const patch: EventPatch = { title: nextTitle };
    if (instance.event.rrule) {
      setPendingScoped({
        kind: "edit",
        eventId: instance.event.id,
        patch,
        occStartMs: instance.occurrenceOriginalStartMs,
        occStartDate: instance.occurrenceOriginalStartDate,
      });
      return;
    }
    void executeUpdate(
      instance.event.id,
      patch,
      "all",
      instance.occurrenceOriginalStartMs,
      instance.occurrenceOriginalStartDate,
    );
  };

  const handleDeleteInstance = (instance: ExpandedEventInstance) => {
    if (instance.calendar.readOnly) return;
    if (instance.event.rrule) {
      setPendingScoped({
        kind: "delete",
        eventId: instance.event.id,
        occStartMs: instance.occurrenceOriginalStartMs,
        occStartDate: instance.occurrenceOriginalStartDate,
      });
      return;
    }
    void executeDelete(
      instance.event.id,
      "all",
      instance.occurrenceOriginalStartMs,
      instance.occurrenceOriginalStartDate,
    );
  };

  const handleChooseScope = (scope: EditScope) => {
    const action = pendingScoped;
    setPendingScoped(null);
    if (!action) return;
    if (action.kind === "edit") {
      let finalPatch = action.patch;
      if (scope === "all") {
        const master = events.find((e) => e.id === action.eventId);
        if (master) {
          finalPatch = adjustPatchForAllScope(
            master,
            action.patch,
            action.occStartMs,
            action.occStartDate,
          );
        }
      }
      void executeUpdate(
        action.eventId,
        finalPatch,
        scope,
        action.occStartMs,
        action.occStartDate,
      );
    } else {
      void executeDelete(
        action.eventId,
        scope,
        action.occStartMs,
        action.occStartDate,
      );
    }
  };

  const handleResolveConflict = async (
    eventId: string,
    resolution: ConflictResolution,
  ) => {
    await backend.resolveConflict(eventId, resolution);
    await refreshAll();
  };

  return (
    <CalendarPrivacy preferences={privacy}>
    <div ref={rootRef} className="cal-root" data-sidebar-overlay={sidebarAsOverlay || undefined}>
      <div className="cal-toolbar-frame" data-tauri-drag-region>
        <CalendarToolbar
          todayKey={todayKey}
          visibleDays={visibleDays}
          onVisibleDaysChange={setVisibleDaysAndPersist}
          showWeekNumber={showWeekNumber}
          onShowWeekNumberChange={setShowWeekNumberAndPersist}
          hourHeight={hourHeight}
          onHourHeightChange={setHourHeightAndPersist}
          use24Hour={use24Hour}
          onUse24HourChange={setUse24HourAndPersist}
          eventStyle={eventStyle}
          onEventStyleChange={setEventStyleAndPersist}
          eventSaturation={eventSaturation}
          onEventSaturationChange={setEventSaturationAndPersist}
          eventLightness={eventLightness}
          onEventLightnessChange={setEventLightnessAndPersist}
          privacy={privacy}
          onPrivacyChange={setPrivacyAndPersist}
          anchorDateKey={anchorDateKey}
          visibleDateKeys={visibleDateKeys}
          sidebarOpen={sidebarVisible}
          onToggleSidebar={toggleSidebar}
          onPrev={goPrev}
          onNext={goNext}
          onToday={goToday}
          onSelectDateKey={(key) => {
            setAlignWeek(true);
            setAnchorDateKey(key);
          }}
          onSyncNow={() => void backend.syncNow()}
          syncUploadDelaySeconds={bootstrap.syncUploadDelaySeconds ?? 10}
          savingSyncUploadDelay={savingSyncUploadDelay}
          onSyncUploadDelayChange={backend.setSyncUploadDelay ? changeSyncUploadDelay : undefined}
          onOpenConflicts={() => {
            void backend.listConflicts().then(setConflicts);
            setConflictsOpen(true);
          }}
          onOpenGoogleConnect={() => setConnectOpen(true)}
          accounts={bootstrap.accounts}
          sync={bootstrap.sync}
          isOnline={isOnline}
        />
      </div>

      {errorBanner && (
        <div className="cal-error-bar" role="alert">
          <span>{privateCalendarText(errorBanner, privacy)}</span>
          <button type="button" onClick={() => setErrorBanner("")}>
            {t("Close")}
          </button>
        </div>
      )}

      <div className="cal-workspace">
        {sidebarAsOverlay && sidebarOverlayOpen && (
          <button
            type="button"
            className="cal-sidebar-scrim"
            aria-label={t("Close")}
            tabIndex={-1}
            onClick={() => setSidebarOverlayOpen(false)}
          />
        )}
        {sidebarVisible && (
          <CalendarSidebar
            todayKey={todayKey}
            anchorDateKey={anchorDateKey}
            showWeekNumber={showWeekNumber}
            onSelectDateKey={(key) => {
              setAlignWeek(true);
              setAnchorDateKey(key);
              if (sidebarAsOverlay) setSidebarOverlayOpen(false);
            }}
            accounts={bootstrap.accounts}
            calendars={bootstrap.calendars}
            onCreateCalendar={handleCreateCalendar}
            onUpdateCalendar={handleUpdateCalendar}
            onDeleteCalendar={handleDeleteCalendar}
            defaultCalendarId={defaultEventCalendarId}
            onSetDefaultCalendar={setDefaultEventCalendarIdAndPersist}
            hasTasks={tasks.length > 0 || Boolean(onToggleTaskStatus)}
            showTasks={showTasks}
            onToggleShowTasks={(next) => {
              setShowTasks(next);
              try {
                localStorage.setItem(SHOW_TASKS_PREF_KEY, String(next));
              } catch {
                // ignore
              }
            }}
            tagStats={availableTagStats}
            selectedTag={selectedTag}
            onSelectTag={setSelectedTag}
            onOpenGoogleConnect={() => setConnectOpen(true)}
            onDisconnectGoogle={async (accountId) => {
              const nextBoot = await backend.disconnectGoogle(accountId);
              setBootstrap(nextBoot);
              await refreshAll();
            }}
          />
        )}

        <TimeGrid
          visibleDays={visibleDays}
          hourHeight={hourHeight}
          use24Hour={use24Hour}
          eventStyle={eventStyle}
          eventSaturation={eventSaturation}
          eventLightness={eventLightness}
          onHourHeightChange={setHourHeightAndPersist}
          onVisibleDaysChange={setVisibleDaysAndPersist}
          onPanDays={handlePanDays}
          visibleDateKeys={visibleDateKeys}
          renderDateKeys={renderDateKeys}
          todayKey={todayKey}
          viewerTz={viewerTz}
          timeZoneControl={<TimeZonePicker value={displayTimeZone.preference} systemTimeZone={displayTimeZone.systemTimeZone} nowMs={nowMs} onChange={displayTimeZone.change} />}
          instances={instances}
          nowMs={nowMs}
          initialScrollMinute={initialPosition?.scrollMinute}
          onScrollPositionChange={handleScrollPosition}
          isQuickPopoverOpen={activeQuickPopover !== null || activeTaskPopover !== null || creation !== null}
          creationPreview={creation?.preview}
          onMoveCreation={savingCreation ? undefined : handleMoveCreation}
          creationColor={creation ? calendarsById.get(creation.preview.calendarId)?.color : defaultCalendar?.color}
          onSelectDateKey={(key) => {
            setAnchorDateKey(key);
            if (visibleDays > 1) setVisibleDaysAndPersist(1);
          }}
          onOpenEvent={(inst, anchorRect) => {
            if (savingCreation) return;
            setCreation(null);
            if (inst.taskMeta) {
              setQuickPopover(null);
              if (anchorRect) {
                setTaskPopover({
                  taskId: inst.taskMeta.taskId,
                  dueTimeOverride: inst.taskMeta.dueTime,
                  durationMs: inst.isAllDay ? undefined : Math.max(60_000, inst.endMs - inst.startMs),
                  linkedEvent: inst.taskMeta.linkedEvent,
                  anchorRect,
                });
              }
              return;
            }
            setTaskPopover(null);
            if (anchorRect) {
              setQuickPopover({ instance: inst, anchorRect });
            } else {
              setQuickPopover(null);
              setEditorInitial(toEditInitial(inst));
            }
          }}
          onCreateRange={(range, anchorRect) => {
            if (savingCreation || !defaultCalendar) return;
            setQuickPopover(null);
            setTaskPopover(null);
            setEditorInitial(null);
            const draft = {
              calendarId: defaultCalendar.id,
              ...range,
              title: "(Untitled)",
              timezone: viewerTz,
              rrule: null,
              colorOverride: null,
            };
            setCreation({ initial: draft, preview: draft, calendar: defaultCalendar, anchorRect, expanded: false });
          }}
          onMoveOrResize={(inst, nextStartMs, nextEndMs) => {
            setQuickPopover(null);
            setTaskPopover(null);
            setCreation(null);
            handleMoveOrResize(inst, nextStartMs, nextEndMs);
          }}
          onMoveOrResizeAllDay={(inst, nextStartDate, nextEndDate) => {
            setQuickPopover(null);
            setTaskPopover(null);
            setCreation(null);
            handleMoveOrResizeAllDay(inst, nextStartDate, nextEndDate);
          }}
          onChangeEventColor={handleChangeEventColor}
          onToggleStrike={(inst) => handleToggleStrike(inst)}
          onDeleteEvent={(inst) => {
            setQuickPopover(null);
            setTaskPopover(null);
            setCreation(null);
            handleDeleteInstance(inst);
          }}
          onToggleTask={(taskId, completed) => {
            void onToggleTaskStatus?.(taskId, completed);
          }}
        />
      </div>

      {activeTaskPopover && (
        <TaskQuickPopover
          task={activeTaskPopover.task}
          anchorRect={activeTaskPopover.anchorRect}
          onToggleComplete={onToggleTaskStatus}
          onSave={onUpdateTask ? async (taskId, patch) => {
            await onUpdateTask(taskId, patch);
            const linked = activeTaskPopover.linkedEvent;
            if (!linked) return;
            if (patch.dueDate && patch.dueTime) {
              const p = parseDateKey(patch.dueDate);
              const [hh, mm] = patch.dueTime.split(":").map(Number);
              if (p.year && p.month && p.day && Number.isFinite(hh) && Number.isFinite(mm)) {
                const startMs = zonedPartsToUtcMs(
                  { year: p.year, month: p.month, day: p.day, hour: hh, minute: mm, second: 0 },
                  viewerTz,
                );
                const endMs = startMs + (activeTaskPopover.durationMs ?? 30 * 60_000);
                await executeUpdate(
                  linked.eventId,
                  {
                    title: patch.title,
                    description: patch.notes,
                    isAllDay: false,
                    startMs,
                    endMs,
                    startDate: null,
                    endDate: null,
                    timezone: viewerTz,
                  },
                  "all",
                  linked.occurrenceOriginalStartMs,
                  linked.occurrenceOriginalStartDate,
                );
              }
            } else {
              await executeDelete(
                linked.eventId,
                "all",
                linked.occurrenceOriginalStartMs,
                linked.occurrenceOriginalStartDate,
              );
            }
          } : undefined}
          onDelete={onDeleteTask ? async (taskId) => {
            await onDeleteTask(taskId);
            const linked = activeTaskPopover.linkedEvent;
            if (linked) {
              await executeDelete(
                linked.eventId,
                "all",
                linked.occurrenceOriginalStartMs,
                linked.occurrenceOriginalStartDate,
              );
            }
          } : undefined}
          onOpenTasks={onOpenTasks}
          onClose={() => setTaskPopover(null)}
        />
      )}

      {activeQuickPopover && (
        <EventQuickPopover
          initial={{ mode: "edit", instance: activeQuickPopover.instance }}
          calendars={bootstrap.calendars}
          availableTags={availableTags}
          defaultCalendarId={defaultEventCalendarId}
          onSetDefaultCalendar={setDefaultEventCalendarIdAndPersist}
          anchorRect={activeQuickPopover.anchorRect}
          use24Hour={use24Hour}
          eventStyle={eventStyle}
          eventSaturation={eventSaturation}
          eventLightness={eventLightness}
          onSave={(draft) => {
            setQuickPopover(null);
            void handleSaveEditor(draft, toEditInitial(activeQuickPopover.instance));
          }}
          onQuickColorChange={(color) => handleChangeEventColor(activeQuickPopover.instance, color)}
          onQuickToggleStrike={(nextTitle) => handleToggleStrike(activeQuickPopover.instance, nextTitle)}
          onDelete={() => {
            setQuickPopover(null);
            handleDeleteInstance(activeQuickPopover.instance);
          }}
          onExpandMore={(override) => {
            setQuickPopover(null);
            setEditorInitial(toEditInitial(activeQuickPopover.instance, override));
          }}
          onClose={() => setQuickPopover(null)}
        />
      )}

      {creation && !creation.expanded && (
        <EventQuickPopover
          initial={{ mode: "create", draft: creation.initial, calendar: creation.calendar }}
          movedTimeRange={creation.movedTimeRange}
          calendars={bootstrap.calendars}
          availableTags={availableTags}
          defaultCalendarId={defaultEventCalendarId}
          onSetDefaultCalendar={setDefaultEventCalendarIdAndPersist}
          anchorRect={creation.anchorRect}
          use24Hour={use24Hour}
          eventStyle={eventStyle}
          eventSaturation={eventSaturation}
          eventLightness={eventLightness}
          saving={savingCreation}
          onDraftChange={handleCreationDraftChange}
          onSave={(draft) => void handleSaveEditor(draft)}
          onExpandMore={(draftOverride) => {
            setCreation({ ...creation, expanded: true });
            setEditorInitial({
              mode: "create",
              calendarId: creation.initial.calendarId,
              timezone: creation.initial.timezone,
              isAllDay: creation.initial.isAllDay,
              startMs: creation.initial.startMs,
              endMs: creation.initial.endMs,
              startDate: creation.initial.startDate,
              endDate: creation.initial.endDate,
              draftOverride,
            });
          }}
          onClose={closeCreation}
        />
      )}

      <EventEditorDialog
        initial={editorInitial}
        calendars={bootstrap.calendars}
        availableTags={availableTags}
        defaultCalendarId={defaultEventCalendarId}
        onSetDefaultCalendar={setDefaultEventCalendarIdAndPersist}
        use24Hour={use24Hour}
        eventStyle={eventStyle}
        eventSaturation={eventSaturation}
        eventLightness={eventLightness}
        saving={savingCreation}
        onSave={(draft, existing) => void handleSaveEditor(draft, existing)}
        onDelete={(existing) => void handleDeleteEditor(existing)}
        onClose={closeCreation}
      />

      <RecurrenceScopeDialog
        open={pendingScoped !== null}
        mode={pendingScoped?.kind === "delete" ? "delete" : "edit"}
        onChoose={handleChooseScope}
        onClose={() => setPendingScoped(null)}
      />

      <GoogleConnectDialog
        open={connectOpen}
        supportsOAuth={backend.supportsGoogleOAuth}
        bootstrap={bootstrap}
        onSaveConfig={async (clientId, clientSecret) => {
          const next = await backend.saveGoogleOAuthConfig(clientId, clientSecret);
          setBootstrap(next);
        }}
        onClearConfig={async () => {
          const next = await backend.clearGoogleOAuthConfig();
          setBootstrap(next);
        }}
        onConnect={async () => {
          const next = await backend.connectGoogle();
          setBootstrap(next);
          await refreshAll();
        }}
        onCancelConnect={() => backend.cancelGoogleConnect()}
        onClose={() => setConnectOpen(false)}
      />

      <ConflictDialog
        open={conflictsOpen}
        conflicts={conflicts}
        onResolve={handleResolveConflict}
        onClose={() => setConflictsOpen(false)}
      />
    </div>
    </CalendarPrivacy>
  );
}
