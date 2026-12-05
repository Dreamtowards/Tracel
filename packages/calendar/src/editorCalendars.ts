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
