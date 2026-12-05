export interface CalendarViewPosition {
  anchorDateKey: string;
  alignWeek: boolean;
  scrollMinute: number | null;
}

const POSITION_KEY = "tracel.calendar.position";
type PositionStorage = Pick<Storage, "getItem" | "setItem">;

export function readCalendarPosition(
  storage?: PositionStorage,
): CalendarViewPosition | null {
  try {
    const raw = (storage ?? sessionStorage).getItem(POSITION_KEY);
    if (!raw) return null;
    const position = JSON.parse(raw) as CalendarViewPosition;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(position.anchorDateKey) ||
      new Date(`${position.anchorDateKey}T00:00:00Z`)
        .toISOString()
        .slice(0, 10) !== position.anchorDateKey ||
      typeof position.alignWeek !== "boolean" ||
      (position.scrollMinute !== null &&
        (typeof position.scrollMinute !== "number" ||
          !Number.isFinite(position.scrollMinute) ||
          position.scrollMinute < 0 ||
          position.scrollMinute > 1440))
    )
      return null;
    return position;
  } catch {
    return null;
  }
}

export function saveCalendarPosition(
  position: CalendarViewPosition,
  storage?: PositionStorage,
): void {
  try {
    (storage ?? sessionStorage).setItem(POSITION_KEY, JSON.stringify(position));
  } catch {
    // Browsing remains available when session storage is unavailable.
  }
}
