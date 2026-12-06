import assert from "node:assert/strict";
import test from "node:test";
import type { CalendarEvent, CalendarSource } from "../src/model";
import { adjustPatchForAllScope, expandEventsForRange, parseRRule, serializeRRule } from "../src/recurrence";
import { getWeekDateKeys, localDayEndMs, localDayStartMs, zonedPartsToUtcMs } from "../src/time";

const cal: CalendarSource = {
  id: "c1",
  accountId: "local",
  provider: "local",
  externalId: "c1",
  name: "Local",
  color: "#5b9bd5",
  timezone: "America/New_York",
  isPrimary: true,
  readOnly: false,
  visible: true,
  sortOrder: 0,
};

const calendarsById = new Map([[cal.id, cal]]);

function baseEvent(overrides: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: "m1",
    calendarId: "c1",
    provider: "local",
    externalId: null,
    icalUid: null,
    etag: null,
    title: "Recurring",
    description: null,
    location: null,
    isAllDay: false,
    startMs: 0,
    endMs: 3_600_000,
    startDate: null,
    endDate: null,
    timezone: "America/New_York",
    rrule: null,
    exdates: [],
    recurringEventId: null,
    originalStartMs: null,
    originalStartDate: null,
    status: "confirmed",
    colorOverride: null,
    syncStatus: "local",
    deleted: false,
    remoteSnapshot: null,
    updatedAtMs: 0,
    ...overrides,
  };
}

test("parseRRule and serializeRRule handle weekdays, positional monthly, count and until", () => {
  const parsed = parseRRule("RRULE:FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR;COUNT=6");
  assert.ok(parsed);
  assert.equal(parsed.freq, "MONTHLY");
  assert.equal(parsed.interval, 2);
  assert.deepEqual(parsed.byDay, [{ nth: -1, day: 5 }]);
  assert.equal(parsed.count, 6);
  assert.equal(serializeRRule(parsed), "FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR;COUNT=6");
});

test("fixed-offset weekdays use their local date across UTC midnight and daylight-saving boundaries", () => {
  const startMs = zonedPartsToUtcMs({ year: 2026, month: 3, day: 6, hour: 0, minute: 30, second: 0 }, "Etc/GMT-8");
  const master = baseEvent({ startMs, endMs: startMs + 900_000, timezone: "Etc/GMT-8", rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=3" });
  const instances = expandEventsForRange([master], calendarsById, startMs - 1, startMs + 6 * 86_400_000, getWeekDateKeys("2026-03-09"));
  assert.deepEqual(instances.map(instance => instance.startMs), [
    Date.UTC(2026, 2, 5, 16, 30), Date.UTC(2026, 2, 8, 16, 30), Date.UTC(2026, 2, 9, 16, 30),
  ]);
});

test("expandEventsForRange preserves wall-clock time across DST and respects exdates & exceptions", () => {
  const startMs = zonedPartsToUtcMs(
    { year: 2026, month: 3, day: 6, hour: 9, minute: 0, second: 0 },
    "America/New_York",
  );
  const master = baseEvent({
    id: "m-dst",
    startMs,
    endMs: startMs + 3_600_000,
    rrule: "FREQ=DAILY;COUNT=5",
    timezone: "America/New_York",
  });
  const cancelledOccMs = zonedPartsToUtcMs(
    { year: 2026, month: 3, day: 8, hour: 9, minute: 0, second: 0 },
    "America/New_York",
  );
  const modifiedOccMs = zonedPartsToUtcMs(
    { year: 2026, month: 3, day: 9, hour: 9, minute: 0, second: 0 },
    "America/New_York",
  );
  const movedStartMs = zonedPartsToUtcMs(
    { year: 2026, month: 3, day: 9, hour: 11, minute: 30, second: 0 },
    "America/New_York",
  );

  const cancelledExc = baseEvent({
    id: "exc-cancel",
    recurringEventId: "m-dst",
    originalStartMs: cancelledOccMs,
    startMs: cancelledOccMs,
    endMs: cancelledOccMs + 3_600_000,
    status: "cancelled",
  });
  const modifiedExc = baseEvent({
    id: "exc-mod",
    title: "Moved 11:30",
    recurringEventId: "m-dst",
    originalStartMs: modifiedOccMs,
    startMs: movedStartMs,
    endMs: movedStartMs + 3_600_000,
  });

  const week = getWeekDateKeys("2026-03-08", 1);
  // Week 2026-03-02..2026-03-08: includes Mar 6, Mar 7 (Mar 8 cancelled!)
  const w1 = expandEventsForRange(
    [master, cancelledExc, modifiedExc],
    calendarsById,
    localDayStartMs(week[0], "America/New_York"),
    localDayEndMs(week[6], "America/New_York"),
    week,
  );
  assert.equal(w1.length, 2);

  // Next week 2026-03-09..2026-03-15: includes Mar 9 (modified 11:30) and Mar 10 (9:00 EDT)
  const week2 = getWeekDateKeys("2026-03-09", 1);
  const w2 = expandEventsForRange(
    [master, cancelledExc, modifiedExc],
    calendarsById,
    localDayStartMs(week2[0], "America/New_York"),
    localDayEndMs(week2[6], "America/New_York"),
    week2,
  );
  assert.equal(w2.length, 2);
  assert.equal(w2[0].event.title, "Moved 11:30");
  assert.equal(w2[0].startMs, movedStartMs);
  assert.equal(
    w2[1].startMs,
    zonedPartsToUtcMs(
      { year: 2026, month: 3, day: 10, hour: 9, minute: 0, second: 0 },
      "America/New_York",
    ),
  );
});

test("monthly recurrence skips non-existent days like Feb 30", () => {
  const startMs = Date.UTC(2026, 0, 30, 10, 0, 0);
  const master = baseEvent({
    id: "m-jan30",
    timezone: "UTC",
    startMs,
    endMs: startMs + 3_600_000,
    rrule: "FREQ=MONTHLY;COUNT=3",
  });
  const febWeek = getWeekDateKeys("2026-02-27", 1);
  const febExpanded = expandEventsForRange(
    [master],
    calendarsById,
    localDayStartMs(febWeek[0], "UTC"),
    localDayEndMs(febWeek[6], "UTC"),
    febExpandedDates(febWeek),
  );
  assert.equal(febExpanded.length, 0);

  const marWeek = getWeekDateKeys("2026-03-30", 1);
  const marExpanded = expandEventsForRange(
    [master],
    calendarsById,
    localDayStartMs(marWeek[0], "UTC"),
    localDayEndMs(marWeek[6], "UTC"),
    marWeek,
  );
  assert.equal(marExpanded.length, 1);
});

test("Google daily series stops at occurrence 730 while local never-ending series continues", () => {
  const startMs = Date.UTC(2024, 6, 31, 4);
  const old = baseEvent({ id: "old-eat", provider: "google", timezone: "Asia/Shanghai", startMs, endMs: startMs + 1_800_000, rrule: "FREQ=DAILY" });
  const current = baseEvent({ ...old, id: "new-eat", startMs: Date.UTC(2026, 7, 17, 4), endMs: Date.UTC(2026, 7, 17, 4, 15) });
  const expand = (events: CalendarEvent[], day: string) => expandEventsForRange(
    events, calendarsById, localDayStartMs(day, "Asia/Shanghai"), localDayEndMs(day, "Asia/Shanghai"), [day],
  );
  assert.equal(expand([old], "2026-07-30").length, 1);
  assert.equal(expand([old], "2026-07-31").length, 0);
  assert.deepEqual(expand([old, current], "2026-08-17").map((i) => i.event.id), ["new-eat"]);
  assert.equal(expand([{ ...old, provider: "local" }], "2026-08-17").length, 1);
  assert.equal(old.rrule, "FREQ=DAILY");
});

test("Google limit counts excluded/cancelled slots and retains earlier COUNT and UNTIL", () => {
  const startMs = Date.UTC(2024, 6, 31, 4);
  const master = baseEvent({ provider: "google", timezone: "UTC", startMs, endMs: startMs + 1_800_000, rrule: "FREQ=DAILY;COUNT=1000", exdates: [String(startMs)] });
  const cancelled = baseEvent({ id: "cancelled", recurringEventId: master.id, originalStartMs: startMs + 86_400_000, status: "cancelled" });
  const expand = (rule: string, day: string) => expandEventsForRange(
    [{ ...master, rrule: rule }, cancelled], calendarsById, localDayStartMs(day, "UTC"), localDayEndMs(day, "UTC"), [day],
  );
  assert.equal(expand(master.rrule!, "2026-07-31").length, 0);
  assert.equal(expand("FREQ=DAILY;COUNT=3", "2024-08-02").length, 1);
  assert.equal(expand("FREQ=DAILY;COUNT=3", "2024-08-03").length, 0);
  assert.equal(expand("FREQ=DAILY;UNTIL=20240802T040000Z", "2024-08-03").length, 0);
});

function febExpandedDates(keys: string[]) {
  return keys;
}

test("adjustPatchForAllScope preserves series anchor date while applying relative shift", () => {
  const monStart = Date.UTC(2026, 10, 30, 9, 0, 0);
  const timedMaster = baseEvent({
    id: "m-timed",
    timezone: "UTC",
    startMs: monStart,
    endMs: monStart + 3_600_000,
    rrule: "FREQ=DAILY",
  });
  const thuOcc = monStart + 3 * 86_400_000;
  const shiftedPatch = adjustPatchForAllScope(
    timedMaster,
    {
      startMs: thuOcc + 1_800_000, // 09:30 on Thursday
      endMs: thuOcc + 7_200_000, // 11:00 on Thursday (90 min)
    },
    thuOcc,
    null,
  );
  assert.equal(shiftedPatch.startMs, monStart + 1_800_000);
  assert.equal(shiftedPatch.endMs, monStart + 7_200_000);

  const allDayMaster = baseEvent({
    id: "m-allday",
    isAllDay: true,
    startDate: "2026-11-30",
    endDate: "2026-12-01",
    rrule: "FREQ=WEEKLY",
  });
  const shiftedAllDay = adjustPatchForAllScope(
    allDayMaster,
    {
      isAllDay: true,
      startDate: "2026-12-08", // shifted +1 day from Dec 7 occurrence
      endDate: "2026-12-10", // 2 days long
    },
    null,
    "2026-12-07",
  );
  assert.equal(shiftedAllDay.startDate, "2026-12-01");
  assert.equal(shiftedAllDay.endDate, "2026-12-03");
});

test("expanding many multi-year recurring events into a 2026 week stays fast and accurate", () => {
  const start2020 = Date.UTC(2020, 0, 1, 9, 0, 0);
  const rules = [
    "FREQ=DAILY",
    "FREQ=WEEKLY;BYDAY=MO,WE,FR",
    "FREQ=MONTHLY",
    "FREQ=YEARLY",
    "FREQ=DAILY;COUNT=10",
  ];
  const masters: CalendarEvent[] = Array.from({ length: 50 }, (_, idx) =>
    baseEvent({
      id: `perf-${idx}`,
      timezone: "America/New_York",
      startMs: start2020 + (idx % 5) * 3_600_000,
      endMs: start2020 + (idx % 5) * 3_600_000 + 1_800_000,
      rrule: rules[idx % rules.length],
    }),
  );
  const week = getWeekDateKeys("2026-12-03", 1);
  const rangeStart = localDayStartMs(week[0], "America/New_York");
  const rangeEnd = localDayEndMs(week[6], "America/New_York");

  const t0 = performance.now();
  const expanded = expandEventsForRange(masters, calendarsById, rangeStart, rangeEnd, week);
  const elapsed = performance.now() - t0;

  // 10 DAILY (70) + 10 WEEKLY*3 (30) + 10 MONTHLY on Dec 1 (10) + 0 YEARLY + 0 ended COUNT=10 = 110
  assert.equal(expanded.length, 110);
  assert.ok(elapsed < 100, `Expected fast expansion (<100ms), got ${elapsed.toFixed(1)}ms`);
});
