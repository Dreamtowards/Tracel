import type { ExpandedEventInstance } from "./model";

export type CalendarDragStep = 1 | 5 | 15;

export function calendarDragStep({ ctrlKey, shiftKey }: { ctrlKey: boolean; shiftKey: boolean }): CalendarDragStep {
  if (ctrlKey) return 1;
  return shiftKey ? 5 : 15;
}

export function snapCalendarMinute(minute: number, direction: "floor" | "ceil" | "round", step: CalendarDragStep = 15) {
  return Math.max(0, Math.min(1440, Math[direction](minute / step) * step));
}

export function getCreationMinuteRange(anchorMinute: number, currentMinute: number, step: CalendarDragStep = 15) {
  if (currentMinute < anchorMinute) {
    return {
      startMinute: Math.min(currentMinute, snapCalendarMinute(anchorMinute - 1, "floor", step)),
      endMinute: anchorMinute,
    };
  }
  return {
    startMinute: anchorMinute,
    endMinute: Math.max(currentMinute, snapCalendarMinute(anchorMinute + 1, "ceil", step)),
  };
}

export interface ZonedDateTimeParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
}

export interface DayTimedSegment<T = ExpandedEventInstance> {
  instance: T;
  dateKey: string;
  startMinute: number; // 0..1440
  endMinute: number; // 0..1440
  isStartSegment: boolean;
  isEndSegment: boolean;
}

export interface AllDayBarSegment {
  instance: ExpandedEventInstance;
  startCol: number;
  spanCols: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
  lane: number;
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
  const p = getZonedParts(nowMs, timeZone);
  return formatDateKey(p.year, p.month, p.day);
}

export function utcMsToDateKey(utcMs: number, timeZone: string): string {
  const p = getZonedParts(utcMs, timeZone);
  return formatDateKey(p.year, p.month, p.day);
}

export function getWeekDateKeys(anchorDateKey: string, weekStartsOn: 0 | 1 = 1): string[] {
  const dow = dayOfWeekForDateKey(anchorDateKey);
  const offset = (dow - weekStartsOn + 7) % 7;
  const start = addDaysToDateKey(anchorDateKey, -offset);
  return Array.from({ length: 7 }, (_, i) => addDaysToDateKey(start, i));
}

export const MIN_VISIBLE_DAYS = 1;
export const MAX_VISIBLE_DAYS = 16;
export const MIN_HOUR_HEIGHT = 28;
export const MAX_HOUR_HEIGHT = 120;
export const DEFAULT_HOUR_HEIGHT = 52;
export const DEFAULT_EVENT_SATURATION = 80;
export const DEFAULT_EVENT_LIGHTNESS = 90;

export function clampVisibleDays(days: number): number {
  if (!Number.isFinite(days)) return 7;
  return Math.max(MIN_VISIBLE_DAYS, Math.min(MAX_VISIBLE_DAYS, Math.round(days)));
}

export function clampHourHeight(height: number): number {
  if (!Number.isFinite(height)) return DEFAULT_HOUR_HEIGHT;
  return Math.max(MIN_HOUR_HEIGHT, Math.min(MAX_HOUR_HEIGHT, Math.round(height)));
}

export function getVisibleDateKeys(
  anchorDateKey: string,
  visibleDays: number,
  weekStartsOn: 0 | 1 = 1,
  alignWeek = true,
): string[] {
  const count = clampVisibleDays(visibleDays);
  if (count === 7 && alignWeek) return getWeekDateKeys(anchorDateKey, weekStartsOn);
  return Array.from({ length: count }, (_, i) => addDaysToDateKey(anchorDateKey, i));
}

const dayStartCache = new Map<string, number>();

export function localDayStartMs(dateKey: string, timeZone: string): number {
  const cacheKey = `${timeZone}|${dateKey}`;
  const cached = dayStartCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const { year, month, day } = parseDateKey(dateKey);
  const ms = zonedPartsToUtcMs({ year, month, day, hour: 0, minute: 0, second: 0 }, timeZone);
  if (dayStartCache.size >= 512) dayStartCache.clear();
  dayStartCache.set(cacheKey, ms);
  return ms;
}

export function localDayEndMs(dateKey: string, timeZone: string): number {
  return localDayStartMs(addDaysToDateKey(dateKey, 1), timeZone);
}

export function allDayExclusiveToInclusive(endDate: string): string {
  return addDaysToDateKey(endDate, -1);
}

export function allDayInclusiveToExclusive(inclusiveEndDate: string): string {
  return addDaysToDateKey(inclusiveEndDate, 1);
}

export function formatClock(hour: number, minute: number, use24Hour = true): string {
  if (use24Hour) {
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }
  const h24 = ((hour % 24) + 24) % 24;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${period}`;
}

export function formatHourLabel(hour: number, use24Hour = true): string {
  if (use24Hour) {
    return `${String(hour).padStart(2, "0")}:00`;
  }
  const h24 = ((hour % 24) + 24) % 24;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12} ${period}`;
}

export function formatMinutesAsClock(minutes: number, use24Hour = true): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(minutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return formatClock(h, m, use24Hour);
}

export function splitInstanceByDays<T extends Pick<ExpandedEventInstance, "isAllDay" | "startMs" | "endMs">>(
  instance: T,
  visibleDateKeys: readonly string[],
  viewerTz: string,
): DayTimedSegment<T>[] {
  if (instance.isAllDay || visibleDateKeys.length === 0) return [];
  const segments: DayTimedSegment<T>[] = [];
  for (const dateKey of visibleDateKeys) {
    const dayStart = localDayStartMs(dateKey, viewerTz);
    const dayEnd = localDayEndMs(dateKey, viewerTz);
    if (instance.endMs <= dayStart || instance.startMs >= dayEnd) continue;
    const clippedStart = Math.max(instance.startMs, dayStart);
    const clippedEnd = Math.min(instance.endMs, dayEnd);
    const startMinute = (clippedStart - dayStart) / 60_000;
    const endMinute = (clippedEnd - dayStart) / 60_000;
    segments.push({
      instance,
      dateKey,
      startMinute,
      endMinute: Math.min(1440, endMinute),
      isStartSegment: instance.startMs >= dayStart,
      isEndSegment: instance.endMs <= dayEnd,
    });
  }
  return segments;
}

export function layoutAllDayBars(
  instances: readonly ExpandedEventInstance[],
  visibleDateKeys: readonly string[],
): { bars: AllDayBarSegment[]; laneCount: number } {
  if (visibleDateKeys.length === 0) return { bars: [], laneCount: 0 };
  const firstKey = visibleDateKeys[0];
  const lastKey = visibleDateKeys[visibleDateKeys.length - 1];
  const afterLastKey = addDaysToDateKey(lastKey, 1);

  const candidates: Array<{
    instance: ExpandedEventInstance;
    startCol: number;
    endCol: number; // exclusive
    continuesBefore: boolean;
    continuesAfter: boolean;
  }> = [];

  for (const inst of instances) {
    if (!inst.isAllDay || !inst.startDate || !inst.endDate) continue;
    if (inst.endDate <= firstKey || inst.startDate >= afterLastKey) continue;
    const clampedStart = inst.startDate < firstKey ? firstKey : inst.startDate;
    const clampedEnd = inst.endDate > afterLastKey ? afterLastKey : inst.endDate;
    const startCol = Math.max(0, diffDateKeys(clampedStart, firstKey));
    const endCol = Math.min(visibleDateKeys.length, diffDateKeys(clampedEnd, firstKey));
    if (endCol <= startCol) continue;
    candidates.push({
      instance: inst,
      startCol,
      endCol,
      continuesBefore: inst.startDate < firstKey,
      continuesAfter: inst.endDate > afterLastKey,
    });
  }

  candidates.sort((a, b) => {
    if (a.startCol !== b.startCol) return a.startCol - b.startCol;
    const spanDiff = b.endCol - b.startCol - (a.endCol - a.startCol);
    if (spanDiff !== 0) return spanDiff;
    return a.instance.event.title.localeCompare(b.instance.event.title);
  });

  const laneEnds: number[] = [];
  const bars: AllDayBarSegment[] = [];
  for (const c of candidates) {
    let lane = laneEnds.findIndex((endCol) => endCol <= c.startCol);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(c.endCol);
    } else {
      laneEnds[lane] = c.endCol;
    }
    bars.push({
      instance: c.instance,
      startCol: c.startCol,
      spanCols: c.endCol - c.startCol,
      continuesBefore: c.continuesBefore,
      continuesAfter: c.continuesAfter,
      lane,
    });
  }
  return { bars, laneCount: laneEnds.length };
}

export function getIsoWeekNumber(dateKey: string): number {
  const { year, month, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  return Math.ceil(((dt.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

export function getContrastTextColor(hex: string): string {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length !== 6) return "#ededf0";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if ([r, g, b].some((v) => Number.isNaN(v))) return "#ededf0";
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.28 ? "#111318" : "#f4f4f7";
}

export function adjustHexColor(
  hex: string,
  saturationPct: number,
  lightnessPct: number,
): string {
  if (saturationPct === 100 && lightnessPct === 100) return hex;
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if ([r, g, b].some((v) => Number.isNaN(v))) return hex;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }

  const nextS = Math.max(0, Math.min(1, s * (saturationPct / 100)));
  const nextL = Math.max(0, Math.min(1, l * (lightnessPct / 100)));

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  let outR: number;
  let outG: number;
  let outB: number;
  if (nextS === 0) {
    outR = nextL;
    outG = nextL;
    outB = nextL;
  } else {
    const q = nextL < 0.5 ? nextL * (1 + nextS) : nextL + nextS - nextL * nextS;
    const p = 2 * nextL - q;
    outR = hue2rgb(p, q, h + 1 / 3);
    outG = hue2rgb(p, q, h);
    outB = hue2rgb(p, q, h - 1 / 3);
  }

  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(outR)}${toHex(outG)}${toHex(outB)}`;
}

/** Parses "09:30", "9:30am", "2:15 pm", "1430", etc. into "HH:MM". */
export function parseFlexibleTime(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const ampmMatch = s.match(/^(\d{1,2})(?::(\d{1,2}))?\s*(am|pm)$/);
  if (ampmMatch) {
    let h = Number(ampmMatch[1]);
    const m = ampmMatch[2] ? Number(ampmMatch[2]) : 0;
    const period = ampmMatch[3];
    if (h < 1 || h > 12 || m < 0 || m > 59) return null;
    if (period === "am") h = h === 12 ? 0 : h;
    else h = h === 12 ? 12 : h + 12;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  const colonMatch = s.match(/^(\d{1,2}):(\d{1,2})$/);
  if (colonMatch) {
    const h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  const digitsMatch = s.match(/^(\d{3,4})$/);
  if (digitsMatch) {
    const padded = digitsMatch[1].padStart(4, "0");
    const h = Number(padded.slice(0, 2));
    const m = Number(padded.slice(2, 4));
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  return null;
}

export function formatDurationShort(minutes: number): string {
  const mins = Math.max(0, Math.round(minutes));
  if (mins < 60) return `${mins}m`;
  const h = mins / 60;
  return Number.isInteger(h) ? `${h}h` : `${Number(h.toFixed(1))}h`;
}
