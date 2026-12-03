export type CalendarProviderId = "local" | "google" | (string & {});

export interface CalendarAccount {
  id: string;
  provider: CalendarProviderId;
  email: string | null;
  displayName: string;
  status: string;
  lastError: string | null;
  lastSyncedAtMs: number | null;
}

export interface CalendarSource {
  id: string;
  accountId: string;
  provider: CalendarProviderId;
  externalId: string;
  name: string;
  color: string;
  timezone: string;
  isPrimary: boolean;
  readOnly: boolean;
  visible: boolean;
  sortOrder: number;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  provider: CalendarProviderId;
  externalId: string | null;
  icalUid: string | null;
  etag: string | null;
  title: string;
  description: string | null;
  location: string | null;
  isAllDay: boolean;
  startMs: number;
  endMs: number;
  startDate: string | null;
  endDate: string | null;
  timezone: string;
  rrule: string | null;
  exdates: string[];
  recurringEventId: string | null;
  originalStartMs: number | null;
  originalStartDate: string | null;
  status: string;
  colorOverride: string | null;
  syncStatus: string;
  deleted: boolean;
  remoteSnapshot: CalendarEvent | null;
  updatedAtMs: number;
}

export interface EventDraft {
  calendarId: string;
  title: string;
  description?: string | null;
  location?: string | null;
  isAllDay: boolean;
  startMs: number;
  endMs: number;
  startDate?: string | null;
  endDate?: string | null;
  timezone: string;
  rrule?: string | null;
  colorOverride?: string | null;
}

export interface EventPatch {
  calendarId?: string;
  title?: string;
  description?: string | null;
  location?: string | null;
  isAllDay?: boolean;
  startMs?: number;
  endMs?: number;
  startDate?: string | null;
  endDate?: string | null;
  timezone?: string;
  rrule?: string | null;
  exdates?: string[];
  colorOverride?: string | null;
}

export type EditScope = "this" | "following" | "all";

export interface CalendarDraft {
  name: string;
  color: string;
  timezone?: string;
}

export interface CalendarPatch {
  name?: string;
  color?: string;
  visible?: boolean;
  timezone?: string;
  sortOrder?: number;
}

export type ConflictResolution = "keepLocal" | "keepRemote";

export interface SyncSummary {
  pendingOutboxCount: number;
  conflictCount: number;
  syncing: boolean;
  lastError: string | null;
  lastSyncedAtMs: number | null;
}

export interface BootstrapPayload {
  accounts: CalendarAccount[];
  calendars: CalendarSource[];
  sync: SyncSummary;
  oauthConfigured: boolean;
  oauthClientIdHint: string | null;
  oauthSource: "custom" | "env" | "builtin" | null;
  oauthHasCustomConfig: boolean;
}

export interface ExpandedEventInstance {
  instanceKey: string;
  event: CalendarEvent;
  calendar: CalendarSource;
  startMs: number;
  endMs: number;
  isAllDay: boolean;
  startDate: string | null;
  endDate: string | null;
  isRecurringInstance: boolean;
  occurrenceOriginalStartMs: number | null;
  occurrenceOriginalStartDate: string | null;
}

export interface CalendarBackend {
  readonly supportsGoogleOAuth: boolean;
  bootstrap(): Promise<BootstrapPayload>;
  listEvents(startMs: number, endMs: number): Promise<CalendarEvent[]>;
  listConflicts(): Promise<CalendarEvent[]>;
  createCalendar(draft: CalendarDraft): Promise<CalendarSource>;
  updateCalendar(id: string, patch: CalendarPatch): Promise<CalendarSource>;
  deleteCalendar(id: string): Promise<void>;
  createEvent(draft: EventDraft): Promise<CalendarEvent>;
  updateEvent(
    id: string,
    patch: EventPatch,
    scope: EditScope,
    occurrenceOriginalStartMs?: number | null,
    occurrenceOriginalStartDate?: string | null,
  ): Promise<CalendarEvent>;
  deleteEvent(
    id: string,
    scope: EditScope,
    occurrenceOriginalStartMs?: number | null,
    occurrenceOriginalStartDate?: string | null,
  ): Promise<void>;
  syncNow(accountId?: string): Promise<void>;
  notifyOnline(): Promise<void>;
  resolveConflict(eventId: string, resolution: ConflictResolution): Promise<CalendarEvent>;
  saveGoogleOAuthConfig(clientId: string, clientSecret: string): Promise<BootstrapPayload>;
  clearGoogleOAuthConfig(): Promise<BootstrapPayload>;
  connectGoogle(): Promise<BootstrapPayload>;
  cancelGoogleConnect(): Promise<void>;
  disconnectGoogle(accountId: string): Promise<BootstrapPayload>;
  subscribe?(listener: () => void): () => void;
}

export const CALENDAR_COLORS = [
  "#5b9bd5",
  "#79d8bd",
  "#68b698",
  "#8e9be0",
  "#a78bfa",
  "#e09153",
  "#d5776b",
  "#c9a962",
  "#6ea8b8",
  "#9ba9b1",
] as const;
