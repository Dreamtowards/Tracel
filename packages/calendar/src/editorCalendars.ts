import type { CalendarSource } from "./model";

export function selectableEventCalendars(
  calendars: readonly CalendarSource[],
  existing?: { calendar: CalendarSource; isRecurring: boolean },
): CalendarSource[] {
  if (existing && (existing.calendar.readOnly || existing.isRecurring))
    return [existing.calendar];
  return calendars.filter(
    (calendar) =>
      !calendar.readOnly &&
      (!existing ||
        (calendar.provider === existing.calendar.provider &&
          calendar.accountId === existing.calendar.accountId)),
  );
}

export function defaultEventCalendar(
  calendars: readonly CalendarSource[],
  preferredCalendarId: string | null,
): CalendarSource | undefined {
  const writable = selectableEventCalendars(calendars);
  return (
    writable.find((calendar) => calendar.id === preferredCalendarId) ??
    writable.find((calendar) => calendar.visible && calendar.isPrimary) ??
    writable.find((calendar) => calendar.visible) ??
    writable.find((calendar) => calendar.isPrimary) ??
    writable[0]
  );
}
