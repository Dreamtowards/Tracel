import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createBrowserCalendarBackend } from "@tracel/calendar/local-backend";
import type {
  BootstrapPayload,
  CalendarBackend,
  CalendarDraft,
  CalendarEvent,
  CalendarPatch,
  CalendarSource,
  ConflictResolution,
  EditScope,
  EventDraft,
  EventPatch,
} from "@tracel/calendar/model";
import { nativeClient } from "./native";

export function createDesktopCalendarBackend(): CalendarBackend {
  if (!nativeClient) {
    return createBrowserCalendarBackend();
  }

  return {
    supportsGoogleOAuth: true,

    bootstrap() {
      return invoke<BootstrapPayload>("calendar_bootstrap");
    },

    listEvents(startMs: number, endMs: number) {
      return invoke<CalendarEvent[]>("calendar_list_events", { startMs, endMs });
    },

    listConflicts() {
      return invoke<CalendarEvent[]>("calendar_list_conflicts");
    },

    createCalendar(draft: CalendarDraft) {
      return invoke<CalendarSource>("calendar_create_calendar", { draft });
    },

    updateCalendar(id: string, patch: CalendarPatch) {
      return invoke<CalendarSource>("calendar_update_calendar", { id, patch });
    },

    deleteCalendar(id: string) {
      return invoke<void>("calendar_delete_calendar", { id });
    },

    createEvent(draft: EventDraft) {
      return invoke<CalendarEvent>("calendar_create_event", { draft });
    },

    updateEvent(
      id: string,
      patch: EventPatch,
      scope: EditScope,
      occurrenceOriginalStartMs?: number | null,
      occurrenceOriginalStartDate?: string | null,
    ) {
      return invoke<CalendarEvent>("calendar_update_event", {
        id,
        patch,
        scope,
        occurrenceOriginalStartMs: occurrenceOriginalStartMs ?? null,
        occurrenceOriginalStartDate: occurrenceOriginalStartDate ?? null,
      });
    },

    deleteEvent(
      id: string,
      scope: EditScope,
      occurrenceOriginalStartMs?: number | null,
      occurrenceOriginalStartDate?: string | null,
    ) {
      return invoke<void>("calendar_delete_event", {
        id,
        scope,
        occurrenceOriginalStartMs: occurrenceOriginalStartMs ?? null,
        occurrenceOriginalStartDate: occurrenceOriginalStartDate ?? null,
      });
    },

    syncNow(accountId?: string) {
      return invoke<void>("calendar_sync_now", { accountId: accountId ?? null });
    },

    setSyncUploadDelay(seconds: number) {
      return invoke<void>("calendar_set_sync_upload_delay", { seconds });
    },

    notifyOnline() {
      return invoke<void>("calendar_notify_online");
    },

    resolveConflict(eventId: string, resolution: ConflictResolution) {
      return invoke<CalendarEvent>("calendar_resolve_conflict", {
        eventId,
        resolution,
      });
    },

    saveGoogleOAuthConfig(clientId: string, clientSecret: string) {
      return invoke<BootstrapPayload>("calendar_google_oauth_config_save", {
        clientId,
        clientSecret,
      });
    },

    clearGoogleOAuthConfig() {
      return invoke<BootstrapPayload>("calendar_google_oauth_config_clear");
    },

    connectGoogle() {
      return invoke<BootstrapPayload>("calendar_google_connect");
    },

    cancelGoogleConnect() {
      return invoke<void>("calendar_google_cancel_connect");
    },

    disconnectGoogle(accountId: string) {
      return invoke<BootstrapPayload>("calendar_google_disconnect", { accountId });
    },

    subscribe(listener: () => void) {
      let active = true;
      const promise = listen("calendar:updated", () => {
        if (active) listener();
      });
      return () => {
        active = false;
        void promise.then((unlisten) => unlisten());
      };
    },
  };
}
