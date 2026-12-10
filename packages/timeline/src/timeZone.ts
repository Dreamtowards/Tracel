export interface ZonedDateTimeParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let cached = dtfCache.get(timeZone);
  if (!cached) {
    cached = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    dtfCache.set(timeZone, cached);
  }
  return cached;
}

export function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function getTimeZoneShortOffset(timeZone: string, date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(date);
    return parts.find((p) => p.type === "timeZoneName")?.value ?? "UTC";
  } catch {
    return "UTC";
  }
}

export function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseDateKey(key: string): { year: number; month: number; day: number } {
  const [y, m, d] = key.split("-").map(Number);
  return { year: y, month: m, day: d };
}

export function dateKeyToUtcDayNumber(key: string): number {
  const { year, month, day } = parseDateKey(key);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function utcDayNumberToDateKey(dayNum: number): string {
  const dt = new Date(dayNum * 86_400_000);
  return formatDateKey(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDaysToDateKey(key: string, deltaDays: number): string {
  return utcDayNumberToDateKey(dateKeyToUtcDayNumber(key) + deltaDays);
}

export function diffDateKeys(a: string, b: string): number {
  return dateKeyToUtcDayNumber(a) - dateKeyToUtcDayNumber(b);
}

/** 0 = Sunday .. 6 = Saturday */
export function dayOfWeekForDateKey(key: string): number {
  const { year, month, day } = parseDateKey(key);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function getZonedParts(utcMs: number, timeZone: string): ZonedDateTimeParts {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = getFormatter(timeZone);
  } catch {
    formatter = getFormatter("UTC");
  }
  const parts = formatter.formatToParts(new Date(utcMs));
  const lookup = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: lookup("year"),
    month: lookup("month"),
    day: lookup("day"),
    hour: lookup("hour") % 24,
    minute: lookup("minute"),
    second: lookup("second"),
  };
}

/**
 * Converts wall-clock date/time in `timeZone` to UTC epoch milliseconds using
 * two-pass offset convergence so DST spring-forward and fall-back transitions are accurate.
 */
export function zonedPartsToUtcMs(parts: ZonedDateTimeParts, timeZone: string): number {
  const targetUtcAsIf = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0,
  );
  let guess = targetUtcAsIf;
  for (let i = 0; i < 3; i += 1) {
    const actual = getZonedParts(guess, timeZone);
    const actualAsIf = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
      0,
    );
    const diff = targetUtcAsIf - actualAsIf;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

export function todayDateKey(nowMs: number = Date.now(), timeZone: string = getLocalTimeZone()): string {
  return utcMsToDateKey(nowMs, timeZone);
}

export function utcMsToDateKey(utcMs: number, timeZone = getLocalTimeZone()): string {
  const p = getZonedParts(utcMs, timeZone);
  return formatDateKey(p.year, p.month, p.day);
}

type LocalDayStart = Readonly<{ ms: number; actualDateKey: string }>;
const dayStartCache = new Map<string, LocalDayStart>();

/** The first instant on or after a date, which can be another date if the requested date was skipped. */
export function localDayStart(dateKey: string, timeZone: string): LocalDayStart {
  const cacheKey = `${timeZone}|${dateKey}`;
  const cached = dayStartCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const { year, month, day } = parseDateKey(dateKey);
  let ms = zonedPartsToUtcMs({ year, month, day, hour: 0, minute: 0, second: 0 }, timeZone);
  // Some zones advance over midnight or skip an entire date. Use the first instant on or after it.
  let actualDateKey = utcMsToDateKey(ms, timeZone);
  if (actualDateKey !== dateKey || utcMsToDateKey(ms - 1, timeZone) >= dateKey) {
    const nominal = Date.UTC(year, month - 1, day);
    let before = nominal - 2 * 86_400_000, after = nominal + 2 * 86_400_000;
    while (after - before > 1) {
      const middle = Math.floor((before + after) / 2);
      if (utcMsToDateKey(middle, timeZone) < dateKey) before = middle;
      else after = middle;
    }
    ms = after;
    actualDateKey = utcMsToDateKey(ms, timeZone);
  }
  if (dayStartCache.size >= 512) dayStartCache.clear();
  const start = { ms, actualDateKey };
  dayStartCache.set(cacheKey, start);
  return start;
}

export function localDayStartMs(dateKey: string, timeZone: string): number {
  return localDayStart(dateKey, timeZone).ms;
}

export function localDayEndMs(dateKey: string, timeZone: string): number {
  return localDayStartMs(addDaysToDateKey(dateKey, 1), timeZone);
}
