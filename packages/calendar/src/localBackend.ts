import type {
  BootstrapPayload,
  CalendarAccount,
  CalendarBackend,
  CalendarDraft,
  CalendarEvent,
  CalendarPatch,
  CalendarSource,
  ConflictResolution,
  EditScope,
  EventDraft,
  EventPatch,
} from "./model";
import { addDaysToDateKey, diffDateKeys, getLocalTimeZone } from "./time";

interface PersistedCalendarState {
  accounts: CalendarAccount[];
  calendars: CalendarSource[];
  events: CalendarEvent[];
}

const DEFAULT_CALENDAR_ID = "local-default";

function makeDefaultState(): PersistedCalendarState {
  return {
    accounts: [
      {
        id: "local",
        provider: "local",
        email: null,
        displayName: "Local",
        status: "local",
        lastError: null,
        lastSyncedAtMs: null,
      },
    ],
    calendars: [
      {
        id: DEFAULT_CALENDAR_ID,
        accountId: "local",
        provider: "local",
        externalId: DEFAULT_CALENDAR_ID,
        name: "Local",
        color: "#5b9bd5",
        timezone: getLocalTimeZone(),
        isPrimary: true,
        readOnly: false,
        visible: true,
        sortOrder: 0,
      },
    ],
    events: [],
  };
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}:${rand}`;
}

function applyUntilBefore(
  rrule: string,
  isAllDay: boolean,
  occStartMs?: number | null,
  occStartDate?: string | null,
): string {
  const parts = rrule
    .trim()
    .replace(/^RRULE:/i, "")
    .split(";")
    .filter((p) => {
      const k = p.split("=")[0]?.trim().toUpperCase();
      return Boolean(k) && k !== "COUNT" && k !== "UNTIL";
    });
  if (isAllDay && occStartDate) {
    const prev = addDaysToDateKey(occStartDate, -1);
    parts.push(`UNTIL=${prev.replaceAll("-", "")}`);
  } else if (occStartMs != null) {
    const d = new Date(occStartMs - 1000);
    parts.push(
      `UNTIL=${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}T${String(d.getUTCHours()).padStart(2, "0")}${String(d.getUTCMinutes()).padStart(2, "0")}${String(d.getUTCSeconds()).padStart(2, "0")}Z`,
    );
  }
  return parts.join(";");
}

function approxAllDayBoundsMs(startDate: string, endDate: string): [number, number] {
  const s = Date.parse(`${startDate}T00:00:00Z`) - 14 * 3_600_000;
  const e = Date.parse(`${endDate}T00:00:00Z`) + 14 * 3_600_000;
  return [s, e];
}

function applyPatch(ev: CalendarEvent, patch: EventPatch): CalendarEvent {
  const next: CalendarEvent = {
    ...ev,
    calendarId: patch.calendarId ?? ev.calendarId,
    title: patch.title !== undefined ? patch.title.trim() || "(Untitled)" : ev.title,
    description:
      patch.description !== undefined
        ? patch.description?.trim() || null
        : ev.description,
    location:
      patch.location !== undefined ? patch.location?.trim() || null : ev.location,
    isAllDay: patch.isAllDay ?? ev.isAllDay,
    timezone: patch.timezone ?? ev.timezone,
    rrule: patch.rrule !== undefined ? patch.rrule?.trim() || null : ev.rrule,
    exdates: patch.exdates ?? ev.exdates,
    colorOverride:
      patch.colorOverride !== undefined ? patch.colorOverride || null : ev.colorOverride,
    updatedAtMs: Date.now(),
  };

  const startDate = patch.startDate !== undefined ? patch.startDate : ev.startDate;
  const endDate = patch.endDate !== undefined ? patch.endDate : ev.endDate;
  if (next.isAllDay && startDate && endDate) {
    const [s, e] = approxAllDayBoundsMs(startDate, endDate);
    next.startDate = startDate;
    next.endDate = endDate;
    next.startMs = s;
    next.endMs = e;
  } else {
    next.isAllDay = false;
    next.startDate = null;
    next.endDate = null;
    next.startMs = patch.startMs ?? ev.startMs;
    next.endMs = Math.max(next.startMs + 60_000, patch.endMs ?? ev.endMs);
  }
  return next;
}

export function createBrowserCalendarBackend(
  storageKey = "tracel.calendar.v1",
): CalendarBackend {
  let memoryFallback: PersistedCalendarState | null = null;
  const listeners = new Set<() => void>();

  const load = (): PersistedCalendarState => {
    try {
      if (typeof localStorage !== "undefined") {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as PersistedCalendarState;
          if (Array.isArray(parsed.calendars) && parsed.calendars.length > 0) {
            return parsed;
          }
        }
      }
    } catch {
      // Ignore storage errors and use memory fallback.
    }
    return memoryFallback ?? makeDefaultState();
  };

  const save = (state: PersistedCalendarState) => {
    memoryFallback = state;
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(storageKey, JSON.stringify(state));
      }
    } catch {
      // Ignore quota errors in preview mode.
    }
    listeners.forEach((fn) => fn());
  };

  const buildBootstrap = (state: PersistedCalendarState): BootstrapPayload => ({
    accounts: state.accounts,
    calendars: [...state.calendars].sort((a, b) => a.sortOrder - b.sortOrder),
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
  });

  return {
    supportsGoogleOAuth: false,

    async bootstrap() {
      return buildBootstrap(load());
    },

    async listEvents(startMs, endMs) {
      const state = load();
      return state.events.filter((ev) => {
        if (ev.deleted) return false;
        if (ev.rrule || ev.recurringEventId) return true;
        return ev.startMs < endMs && ev.endMs > startMs;
      });
    },

    async listConflicts() {
      return [];
    },

    async createCalendar(draft: CalendarDraft) {
      const name = draft.name.trim();
      if (!name) throw new Error("日历名称不能为空");
      const state = load();
      const maxOrder = state.calendars.reduce((m, c) => Math.max(m, c.sortOrder), 0);
      const created: CalendarSource = {
        id: makeId("local"),
        accountId: "local",
        provider: "local",
        externalId: makeId("local"),
        name,
        color: draft.color || "#5b9bd5",
        timezone: draft.timezone || getLocalTimeZone(),
        isPrimary: false,
        readOnly: false,
        visible: true,
        sortOrder: maxOrder + 1,
      };
      save({ ...state, calendars: [...state.calendars, created] });
      return created;
    },

    async updateCalendar(id: string, patch: CalendarPatch) {
      const state = load();
      let updated: CalendarSource | undefined;
      const calendars = state.calendars.map((c) => {
        if (c.id !== id) return c;
        updated = {
          ...c,
          name: patch.name?.trim() || c.name,
          color: patch.color?.trim() || c.color,
          visible: patch.visible ?? c.visible,
          timezone: patch.timezone ?? c.timezone,
          sortOrder: patch.sortOrder ?? c.sortOrder,
        };
        return updated;
      });
      if (!updated) throw new Error("日历不存在");
      save({ ...state, calendars });
      return updated;
    },

    async deleteCalendar(id: string) {
      const state = load();
      const localCals = state.calendars.filter((c) => c.provider === "local");
      if (localCals.length <= 1) throw new Error("至少保留一个本地日历");
      save({
        ...state,
        calendars: state.calendars.filter((c) => c.id !== id),
        events: state.events.filter((e) => e.calendarId !== id),
      });
    },

    async createEvent(draft: EventDraft) {
      const state = load();
      const cal = state.calendars.find((c) => c.id === draft.calendarId);
      if (!cal) throw new Error("目标日历不存在");
      const [startMs, endMs] =
        draft.isAllDay && draft.startDate && draft.endDate
          ? approxAllDayBoundsMs(draft.startDate, draft.endDate)
          : [draft.startMs, Math.max(draft.startMs + 60_000, draft.endMs)];
      const created: CalendarEvent = {
        id: makeId("evt"),
        calendarId: cal.id,
        provider: cal.provider,
        externalId: null,
        icalUid: null,
        etag: null,
        title: draft.title.trim() || "(Untitled)",
        description: draft.description?.trim() || null,
        location: draft.location?.trim() || null,
        isAllDay: draft.isAllDay,
        startMs,
        endMs,
        startDate: draft.isAllDay ? draft.startDate ?? null : null,
        endDate: draft.isAllDay ? draft.endDate ?? null : null,
        timezone: draft.timezone || cal.timezone,
        rrule: draft.rrule?.trim() || null,
        exdates: [],
        recurringEventId: null,
        originalStartMs: null,
        originalStartDate: null,
        status: "confirmed",
        colorOverride: draft.colorOverride ?? null,
        syncStatus: "local",
        deleted: false,
        remoteSnapshot: null,
        updatedAtMs: Date.now(),
      };
      save({ ...state, events: [...state.events, created] });
      return created;
    },

    async updateEvent(id, patch, scope: EditScope, occStartMs, occStartDate) {
      const state = load();
      const existing = state.events.find((e) => e.id === id);
      if (!existing) throw new Error("日程不存在");

      if (!existing.rrule || scope === "all") {
        const updated = applyPatch(existing, patch);
        save({
          ...state,
          events: state.events.map((e) => (e.id === id ? updated : e)),
        });
        return updated;
      }

      if (scope === "this") {
        const occDate = occStartDate ?? existing.startDate;
        const occMs = occStartMs ?? existing.startMs;
        const foundExc = state.events.find(
          (e) =>
            e.recurringEventId === existing.id &&
            ((occDate && e.originalStartDate === occDate) || e.originalStartMs === occMs),
        );
        if (foundExc) {
          const updated = applyPatch(foundExc, patch);
          save({
            ...state,
            events: state.events.map((e) => (e.id === foundExc.id ? updated : e)),
          });
          return updated;
        }
        const dur = Math.max(60_000, existing.endMs - existing.startMs);
        const base: CalendarEvent = {
          ...existing,
          id: makeId("evt"),
          rrule: null,
          exdates: [],
          recurringEventId: existing.id,
          originalStartMs: occMs,
          originalStartDate: occDate,
          startMs: occMs,
          endMs: occMs + dur,
          startDate: occDate,
          endDate:
            existing.isAllDay && occDate && existing.startDate && existing.endDate
              ? addDaysToDateKey(
                  occDate,
                  Math.max(1, diffDateKeys(existing.endDate, existing.startDate)),
                )
              : existing.endDate,
        };
        const createdExc = applyPatch(base, patch);
        save({ ...state, events: [...state.events, createdExc] });
        return createdExc;
      }

      // Following
      const occMs = occStartMs ?? existing.startMs;
      const occDate = occStartDate ?? existing.startDate;
      if (
        (existing.isAllDay && occDate === existing.startDate) ||
        (!existing.isAllDay && occMs <= existing.startMs)
      ) {
        const updated = applyPatch(existing, patch);
        save({
          ...state,
          events: state.events.map((e) => (e.id === id ? updated : e)),
        });
        return updated;
      }
      const truncatedMaster: CalendarEvent = {
        ...existing,
        rrule: applyUntilBefore(existing.rrule, existing.isAllDay, occMs, occDate),
        updatedAtMs: Date.now(),
      };
      const dur = Math.max(60_000, existing.endMs - existing.startMs);
      const successorBase: CalendarEvent = {
        ...existing,
        id: makeId("evt"),
        exdates: [],
        startMs: occMs,
        endMs: occMs + dur,
        startDate: occDate,
        endDate:
          existing.isAllDay && occDate && existing.startDate && existing.endDate
            ? addDaysToDateKey(
                occDate,
                Math.max(1, diffDateKeys(existing.endDate, existing.startDate)),
              )
            : existing.endDate,
      };
      const successor = applyPatch(successorBase, patch);
      save({
        ...state,
        events: [
          ...state.events.map((e) => (e.id === id ? truncatedMaster : e)),
          successor,
        ],
      });
      return successor;
    },

    async deleteEvent(id, scope: EditScope, occStartMs, occStartDate) {
      const state = load();
      const existing = state.events.find((e) => e.id === id);
      if (!existing) return;
      if (!existing.rrule || scope === "all") {
        save({
          ...state,
          events: state.events.filter((e) => e.id !== id && e.recurringEventId !== id),
        });
        return;
      }
      if (scope === "this") {
        const key = existing.isAllDay
          ? occStartDate ?? existing.startDate
          : String(occStartMs ?? existing.startMs);
        if (!key) return;
        const nextExdates = existing.exdates.includes(key)
          ? existing.exdates
          : [...existing.exdates, key];
        save({
          ...state,
          events: state.events
            .filter(
              (e) =>
                !(
                  e.recurringEventId === existing.id &&
                  (e.originalStartDate === key || String(e.originalStartMs) === key)
                ),
            )
            .map((e) => (e.id === existing.id ? { ...e, exdates: nextExdates } : e)),
        });
        return;
      }
      const occMs = occStartMs ?? existing.startMs;
      const occDate = occStartDate ?? existing.startDate;
      if (
        (existing.isAllDay && occDate === existing.startDate) ||
        (!existing.isAllDay && occMs <= existing.startMs)
      ) {
        save({
          ...state,
          events: state.events.filter((e) => e.id !== id && e.recurringEventId !== id),
        });
        return;
      }
      const truncated: CalendarEvent = {
        ...existing,
        rrule: applyUntilBefore(existing.rrule, existing.isAllDay, occMs, occDate),
      };
      save({
        ...state,
        events: state.events
          .filter(
            (e) =>
              !(
                e.recurringEventId === existing.id &&
                (e.originalStartMs ?? e.startMs) >= occMs
              ),
          )
          .map((e) => (e.id === existing.id ? truncated : e)),
      });
    },

    async syncNow() {},
    async notifyOnline() {},
    async resolveConflict(_id, _res: ConflictResolution) {
      throw new Error("Preview mode does not support remote conflicts");
    },
    async saveGoogleOAuthConfig() {
      throw new Error("Google Calendar OAuth requires the Windows desktop client");
    },
    async clearGoogleOAuthConfig() {
      throw new Error("Google Calendar OAuth requires the Windows desktop client");
    },
    async connectGoogle() {
      throw new Error("Google Calendar OAuth requires the Windows desktop client");
    },
    async cancelGoogleConnect() {},
    async disconnectGoogle() {
      return buildBootstrap(load());
    },

    subscribe(listener) {
      listeners.add(listener);
      const sync = (event: StorageEvent) => {
        if (event.key === storageKey && event.storageArea === localStorage) listener();
      };
      if (typeof window !== "undefined") window.addEventListener("storage", sync);
      return () => {
        listeners.delete(listener);
        if (typeof window !== "undefined") window.removeEventListener("storage", sync);
      };
    },
  };
}
