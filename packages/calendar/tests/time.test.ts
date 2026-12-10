import assert from "node:assert/strict";
import test from "node:test";
import type { CalendarEvent, CalendarSource, ExpandedEventInstance } from "../src/model";
import {
  addDaysToDateKey,
  adjustHexColor,
  allDayExclusiveToInclusive,
  allDayInclusiveToExclusive,
  calendarDragStep,
  formatClock,
  formatDurationShort,
  formatHourLabel,
  formatMinutesAsClock,
  getContrastTextColor,
  getCreationMinuteRange,
  getVisibleDateKeys,
  getWeekDateKeys,
  layoutAllDayBars,
  parseFlexibleTime,
  resolveAllDayDragDates,
  snapCalendarMinute,
  splitInstanceByDays,
  zonedPartsToUtcMs,
} from "../src/time";

test("creation and resize boundaries include the hovered quarter-hour without a half-slot dead zone", () => {
  assert.equal(snapCalendarMinute(614.9, "floor"), 600);
  assert.equal(snapCalendarMinute(615, "ceil"), 615);
  assert.equal(snapCalendarMinute(615.1, "ceil"), 630);
  assert.equal(snapCalendarMinute(614.9, "ceil"), 615);
  assert.equal(snapCalendarMinute(599.9, "floor"), 585);
  assert.equal(snapCalendarMinute(-1, "floor"), 0);
  assert.equal(snapCalendarMinute(1441, "ceil"), 1440);
  assert.equal(snapCalendarMinute(607.4, "round"), 600);
  assert.equal(snapCalendarMinute(607.6, "round"), 615);
});

test("creation ranges keep the initial slot when dragging up, down, or back to it", () => {
  assert.deepEqual(getCreationMinuteRange(540, 555, 555), { startMinute: 540, endMinute: 555 });
  assert.deepEqual(getCreationMinuteRange(540, 555, 540), { startMinute: 540, endMinute: 555 });
  assert.deepEqual(getCreationMinuteRange(540, 555, 630), { startMinute: 540, endMinute: 630 });
  assert.deepEqual(getCreationMinuteRange(540, 555, 525), { startMinute: 525, endMinute: 555 });
  assert.deepEqual(getCreationMinuteRange(540, 555, 510), { startMinute: 510, endMinute: 555 });
});

test("drag modifiers choose a finer grid or use Ctrl's one-minute step when combined", () => {
  assert.equal(calendarDragStep({ shiftKey: false, ctrlKey: false }), 15);
  assert.equal(calendarDragStep({ shiftKey: true, ctrlKey: false }), 5);
  assert.equal(calendarDragStep({ shiftKey: false, ctrlKey: true }), 1);
  assert.equal(calendarDragStep({ shiftKey: true, ctrlKey: true }), 1);
  assert.equal(snapCalendarMinute(607.4, "ceil", 5), 610);
  assert.equal(snapCalendarMinute(607.4, "ceil", 1), 608);
  assert.equal(snapCalendarMinute(607.4, "floor", 1), 607);
  assert.equal(snapCalendarMinute(607.6, "round", 1), 608);
});

test("changing precision during creation preserves the initial slot and midnight boundaries", () => {
  assert.deepEqual(getCreationMinuteRange(540, 555, 539), { startMinute: 539, endMinute: 555 });
  assert.deepEqual(getCreationMinuteRange(540, 555, 550), { startMinute: 540, endMinute: 555 });
  assert.deepEqual(getCreationMinuteRange(601, 602, 605), { startMinute: 601, endMinute: 605 });
  assert.deepEqual(getCreationMinuteRange(601, 602, 600), { startMinute: 600, endMinute: 602 });
  assert.deepEqual(getCreationMinuteRange(1425, 1440, 1420), { startMinute: 1420, endMinute: 1440 });
  assert.deepEqual(getCreationMinuteRange(1, 2, 0), { startMinute: 0, endMinute: 2 });
});

const cal: CalendarSource = {
  id: "local-default",
  accountId: "local",
  provider: "local",
  externalId: "local-default",
  name: "Local",
  color: "#5b9bd5",
  timezone: "America/New_York",
  isPrimary: true,
  readOnly: false,
  visible: true,
  sortOrder: 0,
};

function makeInstance(overrides: Partial<ExpandedEventInstance>): ExpandedEventInstance {
  const ev: CalendarEvent = {
    id: "evt-1",
    calendarId: "local-default",
    provider: "local",
    externalId: null,
    icalUid: null,
    etag: null,
    title: "Test",
    description: null,
    location: null,
    isAllDay: false,
    startMs: 0,
    endMs: 3_600_000,
    startDate: null,
    endDate: null,
    timezone: "UTC",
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
  };
  return {
    instanceKey: "evt-1",
    event: ev,
    calendar: cal,
    startMs: ev.startMs,
    endMs: ev.endMs,
    isAllDay: false,
    startDate: null,
    endDate: null,
    isRecurringInstance: false,
    occurrenceOriginalStartMs: null,
    occurrenceOriginalStartDate: null,
    ...overrides,
  };
}

test("week keys are Monday-first and all-day inclusive/exclusive helpers round-trip", () => {
  // 2026-12-03 is Thursday
  const week = getWeekDateKeys("2026-12-03", 1);
  assert.deepEqual(week, [
    "2026-11-30",
    "2026-12-01",
    "2026-12-02",
    "2026-12-03",
    "2026-12-04",
    "2026-12-05",
    "2026-12-06",
  ]);
  assert.equal(addDaysToDateKey("2026-12-31", 1), "2027-01-01");
  assert.equal(allDayExclusiveToInclusive("2026-12-04"), "2026-12-03");
  assert.equal(allDayInclusiveToExclusive("2026-12-03"), "2026-12-04");
});

test("zonedPartsToUtcMs preserves wall-clock time across DST transition", () => {
  // 2026-03-08 is US spring-forward DST in America/New_York
  const beforeDst = zonedPartsToUtcMs(
    { year: 2026, month: 3, day: 7, hour: 9, minute: 0, second: 0 },
    "America/New_York",
  );
  const afterDst = zonedPartsToUtcMs(
    { year: 2026, month: 3, day: 9, hour: 9, minute: 0, second: 0 },
    "America/New_York",
  );
  // 47 hours apart instead of 48 because 2026-03-08 had 23 hours
  assert.equal((afterDst - beforeDst) / 3_600_000, 47);
});

test("splitInstanceByDays splits cross-midnight timed events accurately", () => {
  const startMs = zonedPartsToUtcMs(
    { year: 2026, month: 12, day: 3, hour: 22, minute: 30, second: 0 },
    "Asia/Shanghai",
  );
  const endMs = zonedPartsToUtcMs(
    { year: 2026, month: 12, day: 4, hour: 2, minute: 0, second: 0 },
    "Asia/Shanghai",
  );
  const inst = makeInstance({ startMs, endMs });
  const segs = splitInstanceByDays(inst, ["2026-12-03", "2026-12-04"], "Asia/Shanghai");
  assert.equal(segs.length, 2);
  assert.equal(segs[0].dateKey, "2026-12-03");
  assert.equal(segs[0].startMinute, 22 * 60 + 30);
  assert.equal(segs[0].endMinute, 1440);
  assert.equal(segs[0].isStartSegment, true);
  assert.equal(segs[0].isEndSegment, false);

  assert.equal(segs[1].dateKey, "2026-12-04");
  assert.equal(segs[1].startMinute, 0);
  assert.equal(segs[1].endMinute, 120);
  assert.equal(segs[1].isStartSegment, false);
  assert.equal(segs[1].isEndSegment, true);
});

test("splitInstanceByDays preserves one-minute timed segments", () => {
  const startMs = Date.UTC(2026, 11, 3, 10, 7);
  const inst = makeInstance({ startMs, endMs: startMs + 60_000 });
  const [segment] = splitInstanceByDays(inst, ["2026-12-03"], "UTC");
  assert.equal(segment?.startMinute, 607);
  assert.equal(segment?.endMinute, 608);
});

test("layoutAllDayBars packs multi-day spans and marks week boundary continuations", () => {
  const week = getWeekDateKeys("2026-12-03", 1);
  const b1 = makeInstance({
    instanceKey: "a",
    isAllDay: true,
    startDate: "2026-11-29",
    endDate: "2026-12-02",
  });
  const b2 = makeInstance({
    instanceKey: "b",
    isAllDay: true,
    startDate: "2026-12-01",
    endDate: "2026-12-04",
  });
  const { bars, laneCount } = layoutAllDayBars([b1, b2], week);
  assert.equal(laneCount, 2);
  assert.equal(bars[0].instance.instanceKey, "a");
  assert.equal(bars[0].continuesBefore, true);
  assert.equal(bars[0].continuesAfter, false);
  assert.equal(bars[0].startCol, 0);
  assert.equal(bars[0].spanCols, 2);
  assert.equal(bars[1].lane, 1);
});

test("getVisibleDateKeys supports 1..16 days, clamping, and Monday-first 7-day weeks", () => {
  assert.deepEqual(getVisibleDateKeys("2026-12-03", 1), ["2026-12-03"]);
  assert.deepEqual(getVisibleDateKeys("2026-12-03", 4), [
    "2026-12-03",
    "2026-12-04",
    "2026-12-05",
    "2026-12-06",
  ]);
  assert.equal(getVisibleDateKeys("2026-12-03", 7)[0], "2026-11-30");
  assert.equal(getVisibleDateKeys("2026-12-03", 7, 1, false)[0], "2026-12-03");
  assert.equal(getVisibleDateKeys("2026-12-03", 7, 1, false).length, 7);
  assert.equal(getVisibleDateKeys("2026-12-03", 0).length, 1);
  assert.equal(getVisibleDateKeys("2026-12-03", 16).length, 16);
  assert.equal(getVisibleDateKeys("2026-12-03", 20).length, 16);
});

test("formatClock, formatHourLabel, and formatMinutesAsClock support 24-hour and AM/PM", () => {
  assert.equal(formatClock(0, 5, true), "00:05");
  assert.equal(formatClock(13, 30, true), "13:30");
  assert.equal(formatClock(0, 5, false), "12:05 AM");
  assert.equal(formatClock(12, 0, false), "12:00 PM");
  assert.equal(formatClock(13, 30, false), "1:30 PM");

  assert.equal(formatHourLabel(9, true), "09:00");
  assert.equal(formatHourLabel(9, false), "9 AM");
  assert.equal(formatHourLabel(12, false), "12 PM");
  assert.equal(formatHourLabel(15, false), "3 PM");

  assert.equal(formatMinutesAsClock(1440, true), "24:00");
  assert.equal(formatMinutesAsClock(1440, false), "12:00 AM");
});

test("getContrastTextColor picks dark text for bright colors and light text for dark colors", () => {
  assert.equal(getContrastTextColor("#79d8bd"), "#111318");
  assert.equal(getContrastTextColor("#5b9bd5"), "#111318");
  assert.equal(getContrastTextColor("#1a73e8"), "#f4f4f7");
  assert.equal(getContrastTextColor("#243040"), "#f4f4f7");
});

test("adjustHexColor scales saturation and lightness and preserves original at 100/100", () => {
  assert.equal(adjustHexColor("#5b9bd5", 100, 100), "#5b9bd5");
  assert.equal(adjustHexColor("#5b9bd5", 0, 100), "#989898");
  assert.notEqual(adjustHexColor("#79d8bd", 80, 90), "#79d8bd");
});

test("parseFlexibleTime and formatDurationShort handle 24h, am/pm, and durations", () => {
  assert.equal(parseFlexibleTime("9:30"), "09:30");
  assert.equal(parseFlexibleTime("2:15 pm"), "14:15");
  assert.equal(parseFlexibleTime("12am"), "00:00");
  assert.equal(parseFlexibleTime("12pm"), "12:00");
  assert.equal(parseFlexibleTime("1645"), "16:45");
  assert.equal(parseFlexibleTime("25:00"), null);

  assert.equal(formatDurationShort(45), "45m");
  assert.equal(formatDurationShort(60), "1h");
  assert.equal(formatDurationShort(90), "1.5h");
});

test("resolveAllDayDragDates moves multi-day spans and clamps horizontal resize to at least one day", () => {
  const keys = ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"];

  // Moving a 2-day event (Dec 9..10) right by 2 columns shifts to Dec 11..12.
  assert.deepEqual(
    resolveAllDayDragDates({
      mode: "move-allday",
      origStartDate: "2026-12-09",
      origEndDate: "2026-12-11",
      downCol: 1,
      previewCol: 3,
      renderDateKeys: keys,
    }),
    { startDate: "2026-12-11", endDate: "2026-12-13" },
  );

  // Expanding right edge from Dec 10 to Dec 12 extends exclusive end to Dec 13.
  assert.deepEqual(
    resolveAllDayDragDates({
      mode: "resize-allday-end",
      origStartDate: "2026-12-10",
      origEndDate: "2026-12-11",
      downCol: 2,
      previewCol: 4,
      renderDateKeys: keys,
    }),
    { startDate: "2026-12-10", endDate: "2026-12-13" },
  );

  // Dragging right edge left of start clamps to minimum 1 day (Dec 10..11).
  assert.deepEqual(
    resolveAllDayDragDates({
      mode: "resize-allday-end",
      origStartDate: "2026-12-10",
      origEndDate: "2026-12-12",
      downCol: 3,
      previewCol: 0,
      renderDateKeys: keys,
    }),
    { startDate: "2026-12-10", endDate: "2026-12-11" },
  );

  // Expanding left edge from Dec 10 to Dec 8 moves startDate left while preserving endDate.
  assert.deepEqual(
    resolveAllDayDragDates({
      mode: "resize-allday-start",
      origStartDate: "2026-12-10",
      origEndDate: "2026-12-12",
      downCol: 2,
      previewCol: 0,
      renderDateKeys: keys,
    }),
    { startDate: "2026-12-08", endDate: "2026-12-12" },
  );
});
