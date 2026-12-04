import type { CalendarEvent, CalendarSource, EventPatch, ExpandedEventInstance } from "./model";
import {
  addDaysToDateKey,
  dateKeyToUtcDayNumber,
  dayOfWeekForDateKey,
  diffDateKeys,
  formatDateKey,
  getZonedParts,
  parseDateKey,
  zonedPartsToUtcMs,
} from "./time";

export type RecurrenceFreq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export interface ByDayToken {
  nth?: number;
  day: number; // 0 = SU .. 6 = SA
}

export interface ParsedRRule {
  freq: RecurrenceFreq;
  interval: number;
  count?: number;
  untilMs?: number;
  untilDate?: string;
  byDay?: ByDayToken[];
  byMonthDay?: number[];
  byMonth?: number[];
  wkst: number; // 0..6, default 1 (MO)
}

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

export function parseRRule(raw: string): ParsedRRule | null {
  const cleaned = raw.trim().replace(/^RRULE:/i, "");
  if (!cleaned) return null;
  const map = new Map<string, string>();
  for (const part of cleaned.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toUpperCase();
    const val = part.slice(eq + 1).trim();
    if (key && val) map.set(key, val);
  }
  const freq = map.get("FREQ")?.toUpperCase();
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") {
    return null;
  }
  const intervalRaw = Number(map.get("INTERVAL") ?? "1");
  const interval = Number.isFinite(intervalRaw) && intervalRaw >= 1 ? Math.floor(intervalRaw) : 1;

  const countRaw = map.get("COUNT");
  const count = countRaw && /^\d+$/.test(countRaw) ? Math.max(1, Number(countRaw)) : undefined;

  let untilMs: number | undefined;
  let untilDate: string | undefined;
  const untilRaw = map.get("UNTIL");
  if (untilRaw) {
    const mDate = /^(\d{4})(\d{2})(\d{2})$/.exec(untilRaw);
    const mUtc = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(untilRaw);
    const mLocal = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(untilRaw);
    if (mDate) {
      untilDate = `${mDate[1]}-${mDate[2]}-${mDate[3]}`;
      untilMs = Date.UTC(Number(mDate[1]), Number(mDate[2]) - 1, Number(mDate[3]), 23, 59, 59, 999);
    } else if (mUtc) {
      untilMs = Date.UTC(
        Number(mUtc[1]),
        Number(mUtc[2]) - 1,
        Number(mUtc[3]),
        Number(mUtc[4]),
        Number(mUtc[5]),
        Number(mUtc[6]),
        999,
      );
      untilDate = `${mUtc[1]}-${mUtc[2]}-${mUtc[3]}`;
    } else if (mLocal) {
      untilMs = Date.UTC(
        Number(mLocal[1]),
        Number(mLocal[2]) - 1,
        Number(mLocal[3]),
        Number(mLocal[4]),
        Number(mLocal[5]),
        Number(mLocal[6]),
        999,
      );
      untilDate = `${mLocal[1]}-${mLocal[2]}-${mLocal[3]}`;
    }
  }

  let byDay: ByDayToken[] | undefined;
  const byDayRaw = map.get("BYDAY");
  if (byDayRaw) {
    const tokens: ByDayToken[] = [];
    for (const item of byDayRaw.split(",")) {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(item.trim());
      if (!m) continue;
      const dayIdx = WEEKDAY_CODES.indexOf(m[2].toUpperCase() as (typeof WEEKDAY_CODES)[number]);
      if (dayIdx === -1) continue;
      tokens.push({
        nth: m[1] ? Number(m[1]) : undefined,
        day: dayIdx,
      });
    }
    if (tokens.length > 0) byDay = tokens;
  }

  let byMonthDay: number[] | undefined;
  const bmdRaw = map.get("BYMONTHDAY");
  if (bmdRaw) {
    const nums = bmdRaw
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= 31);
    if (nums.length > 0) byMonthDay = nums;
  }

  let byMonth: number[] | undefined;
  const bmRaw = map.get("BYMONTH");
  if (bmRaw) {
    const nums = bmRaw
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 12);
    if (nums.length > 0) byMonth = nums;
  }

  const wkstCode = map.get("WKST")?.toUpperCase();
  const wkstIdx = wkstCode
    ? WEEKDAY_CODES.indexOf(wkstCode as (typeof WEEKDAY_CODES)[number])
    : -1;

  return {
    freq,
    interval,
    count,
    untilMs,
    untilDate,
    byDay,
    byMonthDay,
    byMonth,
    wkst: wkstIdx === -1 ? 1 : wkstIdx,
  };
}

export function serializeRRule(rule: ParsedRRule): string {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.byMonth?.length) parts.push(`BYMONTH=${rule.byMonth.join(",")}`);
  if (rule.byMonthDay?.length) parts.push(`BYMONTHDAY=${rule.byMonthDay.join(",")}`);
  if (rule.byDay?.length) {
    parts.push(
      `BYDAY=${rule.byDay.map((t) => `${t.nth ?? ""}${WEEKDAY_CODES[t.day]}`).join(",")}`,
    );
  }
  if (rule.count != null) parts.push(`COUNT=${rule.count}`);
  if (rule.untilDate && rule.untilMs == null) {
    parts.push(`UNTIL=${rule.untilDate.replaceAll("-", "")}`);
  } else if (rule.untilMs != null) {
    const d = new Date(rule.untilMs);
    parts.push(
      `UNTIL=${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}T${String(d.getUTCHours()).padStart(2, "0")}${String(d.getUTCMinutes()).padStart(2, "0")}${String(d.getUTCSeconds()).padStart(2, "0")}Z`,
    );
  }
  return parts.join(";");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function nthWeekdayMatchesInMonth(
  year: number,
  month: number,
  day: number,
  tokens: readonly ByDayToken[],
): boolean {
  const totalDays = daysInMonth(year, month);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  for (const tok of tokens) {
    if (tok.day !== dow) continue;
    if (tok.nth == null) return true;
    if (tok.nth > 0) {
      const nth = Math.floor((day - 1) / 7) + 1;
      if (nth === tok.nth) return true;
    } else {
      const negNth = -(Math.floor((totalDays - day) / 7) + 1);
      if (negNth === tok.nth) return true;
    }
  }
  return false;
}

function monthDayMatches(year: number, month: number, day: number, allowed: readonly number[]): boolean {
  const totalDays = daysInMonth(year, month);
  return allowed.some((target) => (target > 0 ? day === target : day === totalDays + 1 + target));
}

function generateSeriesDateKeys(
  seriesStartDateKey: string,
  rule: ParsedRRule,
  horizonEndDateKey: string,
  minDateKey?: string,
): string[] {
  const startParts = parseDateKey(seriesStartDateKey);
  const horizonDayNum = dateKeyToUtcDayNumber(horizonEndDateKey);
  const canFastForward = rule.count == null && Boolean(minDateKey && minDateKey > seriesStartDateKey);
  const minDayNum = canFastForward && minDateKey ? dateKeyToUtcDayNumber(minDateKey) : 0;
  const maxSteps = 5000;
  const results: string[] = [];

  if (rule.freq === "DAILY") {
    let cur = seriesStartDateKey;
    if (canFastForward) {
      const startDayNum = dateKeyToUtcDayNumber(seriesStartDateKey);
      if (minDayNum > startDayNum) {
        const jumpSteps = Math.floor((minDayNum - startDayNum) / rule.interval);
        if (jumpSteps > 0) {
          cur = addDaysToDateKey(seriesStartDateKey, jumpSteps * rule.interval);
        }
      }
    }
    for (let i = 0; i < maxSteps; i += 1) {
      if (dateKeyToUtcDayNumber(cur) > horizonDayNum) break;
      if (rule.untilDate && cur > rule.untilDate) break;
      if (!rule.byDay || rule.byDay.some((t) => t.day === dayOfWeekForDateKey(cur))) {
        results.push(cur);
        if (rule.count != null && results.length >= rule.count) break;
      }
      cur = addDaysToDateKey(cur, rule.interval);
    }
    return results;
  }

  if (rule.freq === "WEEKLY") {
    const targetDays = (
      rule.byDay?.map((t) => t.day) ?? [dayOfWeekForDateKey(seriesStartDateKey)]
    ).sort((a, b) => ((a - rule.wkst + 7) % 7) - ((b - rule.wkst + 7) % 7));
    const startDow = dayOfWeekForDateKey(seriesStartDateKey);
    const weekStartOffset = (startDow - rule.wkst + 7) % 7;
    let weekAnchor = addDaysToDateKey(seriesStartDateKey, -weekStartOffset);
    if (canFastForward) {
      const weekAnchorDayNum = dateKeyToUtcDayNumber(weekAnchor);
      if (minDayNum > weekAnchorDayNum) {
        const jumpSteps = Math.floor((minDayNum - weekAnchorDayNum) / (7 * rule.interval));
        if (jumpSteps > 0) {
          weekAnchor = addDaysToDateKey(weekAnchor, jumpSteps * 7 * rule.interval);
        }
      }
    }

    for (let w = 0; w < maxSteps; w += 1) {
      if (dateKeyToUtcDayNumber(weekAnchor) > horizonDayNum) break;
      for (const dow of targetDays) {
        const candidate = addDaysToDateKey(weekAnchor, (dow - rule.wkst + 7) % 7);
        if (candidate < seriesStartDateKey) continue;
        if (dateKeyToUtcDayNumber(candidate) > horizonDayNum) return results;
        if (rule.untilDate && candidate > rule.untilDate) return results;
        results.push(candidate);
        if (rule.count != null && results.length >= rule.count) return results;
      }
      weekAnchor = addDaysToDateKey(weekAnchor, 7 * rule.interval);
    }
    return results;
  }

  if (rule.freq === "MONTHLY") {
    let monthIndex = startParts.year * 12 + (startParts.month - 1);
    if (canFastForward && minDateKey) {
      const minParts = parseDateKey(minDateKey);
      const minMonthIndex = minParts.year * 12 + (minParts.month - 1);
      if (minMonthIndex > monthIndex) {
        const jumpSteps = Math.floor((minMonthIndex - monthIndex) / rule.interval);
        if (jumpSteps > 0) {
          monthIndex += jumpSteps * rule.interval;
        }
      }
    }
    for (let step = 0; step < maxSteps; step += 1) {
      const year = Math.floor(monthIndex / 12);
      const month = (monthIndex % 12) + 1;
      const monthStartKey = formatDateKey(year, month, 1);
      if (dateKeyToUtcDayNumber(monthStartKey) > horizonDayNum) break;
      if (!rule.byMonth || rule.byMonth.includes(month)) {
        const total = daysInMonth(year, month);
        for (let day = 1; day <= total; day += 1) {
          let match = false;
          if (rule.byDay) {
            match = nthWeekdayMatchesInMonth(year, month, day, rule.byDay);
          } else if (rule.byMonthDay) {
            match = monthDayMatches(year, month, day, rule.byMonthDay);
          } else {
            match = day === startParts.day;
          }
          if (!match) continue;
          const candidate = formatDateKey(year, month, day);
          if (candidate < seriesStartDateKey) continue;
          if (dateKeyToUtcDayNumber(candidate) > horizonDayNum) return results;
          if (rule.untilDate && candidate > rule.untilDate) return results;
          results.push(candidate);
          if (rule.count != null && results.length >= rule.count) return results;
        }
      }
      monthIndex += rule.interval;
    }
    return results;
  }

  // YEARLY
  let year = startParts.year;
  if (canFastForward && minDateKey) {
    const minParts = parseDateKey(minDateKey);
    if (minParts.year > year) {
      const jumpSteps = Math.floor((minParts.year - year) / rule.interval);
      if (jumpSteps > 0) {
        year += jumpSteps * rule.interval;
      }
    }
  }
  for (let step = 0; step < maxSteps; step += 1) {
    const yearStartKey = formatDateKey(year, 1, 1);
    if (dateKeyToUtcDayNumber(yearStartKey) > horizonDayNum) break;
    const months = rule.byMonth ?? [startParts.month];
    for (const month of months) {
      const total = daysInMonth(year, month);
      for (let day = 1; day <= total; day += 1) {
        let match = false;
        if (rule.byDay) {
          match = nthWeekdayMatchesInMonth(year, month, day, rule.byDay);
        } else if (rule.byMonthDay) {
          match = monthDayMatches(year, month, day, rule.byMonthDay);
        } else {
          match = day === startParts.day;
        }
        if (!match) continue;
        const candidate = formatDateKey(year, month, day);
        if (candidate < seriesStartDateKey) continue;
        if (dateKeyToUtcDayNumber(candidate) > horizonDayNum) return results;
        if (rule.untilDate && candidate > rule.untilDate) return results;
        results.push(candidate);
        if (rule.count != null && results.length >= rule.count) return results;
      }
    }
    year += rule.interval;
  }
  return results;
}

export function expandEventsForRange(
  events: readonly CalendarEvent[],
  calendarsById: ReadonlyMap<string, CalendarSource>,
  rangeStartMs: number,
  rangeEndMs: number,
  visibleDateKeys: readonly string[],
): ExpandedEventInstance[] {
  const firstVisible = visibleDateKeys[0];
  const lastVisible = visibleDateKeys[visibleDateKeys.length - 1];
  const afterLastVisible = lastVisible ? addDaysToDateKey(lastVisible, 1) : undefined;

  // Group exception overrides/cancellations by recurringEventId -> original key.
  const exceptionsByMaster = new Map<string, Map<string, CalendarEvent>>();
  const emittedExceptionIds = new Set<string>();

  for (const ev of events) {
    if (ev.deleted || !ev.recurringEventId) continue;
    let map = exceptionsByMaster.get(ev.recurringEventId);
    if (!map) {
      map = new Map();
      exceptionsByMaster.set(ev.recurringEventId, map);
    }
    const key = ev.originalStartDate ?? (ev.originalStartMs != null ? String(ev.originalStartMs) : null);
    if (key) map.set(key, ev);
  }

  const out: ExpandedEventInstance[] = [];
  const overlapsWindow = (ev: CalendarEvent): boolean => {
    if (ev.isAllDay && ev.startDate && ev.endDate && firstVisible && afterLastVisible) {
      return ev.endDate > firstVisible && ev.startDate < afterLastVisible;
    }
    return ev.startMs < rangeEndMs && ev.endMs > rangeStartMs;
  };

  for (const ev of events) {
    if (ev.deleted || ev.status === "cancelled") continue;
    const cal = calendarsById.get(ev.calendarId);
    if (!cal || !cal.visible) continue;

    // Exceptions are emitted either via master substitution or fallback below if rescheduled into view.
    if (ev.recurringEventId) continue;

    if (!ev.rrule) {
      if (!overlapsWindow(ev)) continue;
      out.push({
        instanceKey: ev.id,
        event: ev,
        calendar: cal,
        startMs: ev.startMs,
        endMs: ev.endMs,
        isAllDay: ev.isAllDay,
        startDate: ev.startDate,
        endDate: ev.endDate,
        isRecurringInstance: false,
        occurrenceOriginalStartMs: null,
        occurrenceOriginalStartDate: null,
      });
      continue;
    }

    const parsed = parseRRule(ev.rrule);
    if (!parsed) {
      if (overlapsWindow(ev)) {
        out.push({
          instanceKey: ev.id,
          event: ev,
          calendar: cal,
          startMs: ev.startMs,
          endMs: ev.endMs,
          isAllDay: ev.isAllDay,
          startDate: ev.startDate,
          endDate: ev.endDate,
          isRecurringInstance: false,
          occurrenceOriginalStartMs: null,
          occurrenceOriginalStartDate: null,
        });
      }
      continue;
    }

    // Google limits a recurring series to 730 occurrences even when RRULE has no COUNT.
    // Keep this provider display policy out of the persisted rule and local calendars.
    if (ev.provider === "google") parsed.count = Math.min(parsed.count ?? 730, 730);

    const seriesTz = ev.timezone || cal.timezone || "UTC";
    const seriesStartParts = getZonedParts(ev.startMs, seriesTz);
    const seriesStartDateKey = ev.isAllDay && ev.startDate
      ? ev.startDate
      : formatDateKey(seriesStartParts.year, seriesStartParts.month, seriesStartParts.day);
    const horizonDateKey = lastVisible
      ? addDaysToDateKey(lastVisible, 2)
      : addDaysToDateKey(seriesStartDateKey, 14);

    const exdateSet = new Set(ev.exdates);
    const masterExceptions = exceptionsByMaster.get(ev.id);
    const durationMs = Math.max(60_000, ev.endMs - ev.startMs);
    const allDaySpanDays =
      ev.isAllDay && ev.startDate && ev.endDate
        ? Math.max(1, diffDateKeys(ev.endDate, ev.startDate))
        : 1;
    const minPaddingDays = ev.isAllDay
      ? allDaySpanDays + 1
      : Math.ceil(durationMs / 86_400_000) + 2;
    const minRelevantDateKey = firstVisible
      ? addDaysToDateKey(firstVisible, -minPaddingDays)
      : undefined;

    const occurrenceDates = generateSeriesDateKeys(
      seriesStartDateKey,
      parsed,
      horizonDateKey,
      minRelevantDateKey,
    );
    for (const occDateKey of occurrenceDates) {
      if (minRelevantDateKey && occDateKey < minRelevantDateKey) continue;
      if (ev.isAllDay) {
        if (exdateSet.has(occDateKey)) continue;
        const exc = masterExceptions?.get(occDateKey);
        if (exc) {
          emittedExceptionIds.add(exc.id);
          if (exc.status !== "cancelled" && overlapsWindow(exc)) {
            out.push({
              instanceKey: `${ev.id}:${occDateKey}`,
              event: exc,
              calendar: cal,
              startMs: exc.startMs,
              endMs: exc.endMs,
              isAllDay: exc.isAllDay,
              startDate: exc.startDate,
              endDate: exc.endDate,
              isRecurringInstance: true,
              occurrenceOriginalStartMs: exc.originalStartMs,
              occurrenceOriginalStartDate: exc.originalStartDate ?? occDateKey,
            });
          }
          continue;
        }
        const occEndDate = addDaysToDateKey(occDateKey, allDaySpanDays);
        if (firstVisible && afterLastVisible && (occEndDate <= firstVisible || occDateKey >= afterLastVisible)) {
          continue;
        }
        if (parsed.untilDate && occDateKey > parsed.untilDate) continue;
        out.push({
          instanceKey: `${ev.id}:${occDateKey}`,
          event: ev,
          calendar: cal,
          startMs: ev.startMs,
          endMs: ev.endMs,
          isAllDay: true,
          startDate: occDateKey,
          endDate: occEndDate,
          isRecurringInstance: true,
          occurrenceOriginalStartMs: null,
          occurrenceOriginalStartDate: occDateKey,
        });
      } else {
        const dp = parseDateKey(occDateKey);
        const occStartMs = zonedPartsToUtcMs(
          {
            year: dp.year,
            month: dp.month,
            day: dp.day,
            hour: seriesStartParts.hour,
            minute: seriesStartParts.minute,
            second: seriesStartParts.second,
          },
          seriesTz,
        );
        if (parsed.untilMs != null && occStartMs > parsed.untilMs) break;
        const occKey = String(occStartMs);
        if (exdateSet.has(occKey) || exdateSet.has(occDateKey)) continue;

        const exc = masterExceptions?.get(occKey) ?? masterExceptions?.get(occDateKey);
        if (exc) {
          emittedExceptionIds.add(exc.id);
          if (exc.status !== "cancelled" && overlapsWindow(exc)) {
            out.push({
              instanceKey: `${ev.id}:${occStartMs}`,
              event: exc,
              calendar: cal,
              startMs: exc.startMs,
              endMs: exc.endMs,
              isAllDay: exc.isAllDay,
              startDate: exc.startDate,
              endDate: exc.endDate,
              isRecurringInstance: true,
              occurrenceOriginalStartMs: exc.originalStartMs ?? occStartMs,
              occurrenceOriginalStartDate: exc.originalStartDate,
            });
          }
          continue;
        }

        const occEndMs = occStartMs + durationMs;
        if (occEndMs <= rangeStartMs || occStartMs >= rangeEndMs) continue;
        out.push({
          instanceKey: `${ev.id}:${occStartMs}`,
          event: ev,
          calendar: cal,
          startMs: occStartMs,
          endMs: occEndMs,
          isAllDay: false,
          startDate: null,
          endDate: null,
          isRecurringInstance: true,
          occurrenceOriginalStartMs: occStartMs,
          occurrenceOriginalStartDate: null,
        });
      }
    }
  }

  // Emit any modified exception whose original date fell outside the generated horizon
  // (or whose master wasn't fetched) if its rescheduled time lands inside the visible window.
  for (const ev of events) {
    if (ev.deleted || ev.status === "cancelled" || !ev.recurringEventId) continue;
    if (emittedExceptionIds.has(ev.id)) continue;
    const cal = calendarsById.get(ev.calendarId);
    if (!cal || !cal.visible) continue;
    if (!overlapsWindow(ev)) continue;
    out.push({
      instanceKey: ev.id,
      event: ev,
      calendar: cal,
      startMs: ev.startMs,
      endMs: ev.endMs,
      isAllDay: ev.isAllDay,
      startDate: ev.startDate,
      endDate: ev.endDate,
      isRecurringInstance: true,
      occurrenceOriginalStartMs: ev.originalStartMs,
      occurrenceOriginalStartDate: ev.originalStartDate,
    });
  }

  return out;
}

/**
 * When editing `"all"` events from a later recurring occurrence, keep the master's
 * original anchor date and apply only the relative time/day shift and new duration.
 */
export function adjustPatchForAllScope(
  master: CalendarEvent,
  patch: EventPatch,
  occStartMs: number | null,
  occStartDate: string | null,
): EventPatch {
  const effectiveIsAllDay = patch.isAllDay ?? master.isAllDay;
  if (!master.isAllDay && !effectiveIsAllDay && patch.startMs != null && patch.endMs != null && occStartMs != null) {
    const deltaStartMs = patch.startMs - occStartMs;
    const durationMs = Math.max(60_000, patch.endMs - patch.startMs);
    return {
      ...patch,
      startMs: master.startMs + deltaStartMs,
      endMs: master.startMs + deltaStartMs + durationMs,
    };
  }
  if (
    master.isAllDay &&
    effectiveIsAllDay &&
    patch.startDate &&
    patch.endDate &&
    occStartDate &&
    master.startDate
  ) {
    const deltaDays = diffDateKeys(patch.startDate, occStartDate);
    const spanDays = Math.max(1, diffDateKeys(patch.endDate, patch.startDate));
    const nextStartDate = addDaysToDateKey(master.startDate, deltaDays);
    const nextEndDate = addDaysToDateKey(nextStartDate, spanDays);
    return {
      ...patch,
      startDate: nextStartDate,
      endDate: nextEndDate,
    };
  }
  return patch;
}
