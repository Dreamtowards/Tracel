import assert from "node:assert/strict";
import test from "node:test";
import { parseTimeZonePreference, readTimeZonePreference, saveTimeZonePreference, TIME_ZONE_PREF_KEY } from "../src/timeZonePreference";
import { getTimeZoneShortOffset, getZonedParts, localDayStartMs, todayDateKey, zonedPartsToUtcMs } from "../src/time";
import { fixedTimeZone, fixedTimeZones } from "../src/fixedTimeZones";
import { timeZoneLabel } from "../src/timeZoneCatalog";
import { createBrowserCalendarBackend } from "../src/localBackend";

test("numeric choices are unique, ordered fixed IANA offsets and retain their sign in every season", () => {
  assert.equal(fixedTimeZones.length, 27);
  assert.deepEqual(fixedTimeZones.map(option => option.hours), Array.from({ length: 27 }, (_, index) => index - 12));
  assert.equal(new Set(fixedTimeZones.map(option => option.timeZone)).size, 27);
  for (const option of fixedTimeZones) {
    assert.equal(parseTimeZonePreference(option.timeZone), option.timeZone);
    assert.equal(fixedTimeZone(option.timeZone), option);
    assert.equal(timeZoneLabel(option.timeZone, "en"), option.label);
    for (const month of [1, 7]) {
      const timestamp = zonedPartsToUtcMs({ year: 2026, month, day: 15, hour: 9, minute: 30, second: 0 }, option.timeZone);
      assert.equal(timestamp, Date.UTC(2026, month - 1, 15, 9 - option.hours, 30));
      assert.equal(getZonedParts(timestamp, option.timeZone).hour, 9);
    }
  }
  assert.equal(fixedTimeZone("America/Halifax"), undefined);
  assert.equal(timeZoneLabel("America/New_York", "en"), "America/New York");
});

test("new numeric-zone events retain fixed time zone identity and recurrence when saved", async () => {
  const backend = createBrowserCalendarBackend("test-fixed-offset");
  const { calendars } = await backend.bootstrap();
  const zone = fixedTimeZones.find(option => option.hours === 8)!.timeZone;
  const startMs = zonedPartsToUtcMs({ year: 2026, month: 12, day: 6, hour: 9, minute: 0, second: 0 }, zone);
  const created = await backend.createEvent({ calendarId: calendars[0]!.id, title: "Fixed time zone", timezone: zone, startMs, endMs: startMs + 3_600_000, isAllDay: false, rrule: "FREQ=DAILY;COUNT=3" });
  const [saved] = await backend.listEvents(startMs - 1, startMs + 86_400_000);
  assert.equal(saved.id, created.id);
  assert.equal(saved.timezone, "Etc/GMT-8");
  assert.equal(saved.startMs, Date.UTC(2026, 11, 6, 1));
  assert.equal(saved.rrule, "FREQ=DAILY;COUNT=3");
});

test("display time zone preferences accept IANA names, persist selection and restore computer mode", () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  assert.equal(readTimeZonePreference(storage), null);
  for (const zone of ["Asia/Shanghai", "America/Halifax", "Asia/Kathmandu", "UTC"]) {
    assert.equal(parseTimeZonePreference(zone), zone);
    saveTimeZonePreference(zone, storage);
    assert.equal(readTimeZonePreference(storage), zone);
  }
  saveTimeZonePreference(null, storage);
  assert.equal(values.get(TIME_ZONE_PREF_KEY), "system");
  assert.equal(readTimeZonePreference(storage), null);
  for (const value of [null, "system", "", "invalid", "GMT-4", "+08:00"]) assert.equal(parseTimeZonePreference(value), null);
});

test("bad or unavailable preference storage retains the normal computer default", () => {
  assert.equal(readTimeZonePreference({ getItem: () => "Not/A_Zone", setItem: () => {} }), null);
  const unavailable = { getItem(): string { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.equal(readTimeZonePreference(unavailable), null);
  assert.doesNotThrow(() => saveTimeZonePreference("Asia/Shanghai", unavailable));
});

test("viewer zones change the calendar day and grid conversion, with DST and fractional offsets", () => {
  const instant = Date.UTC(2026, 11, 5, 22);
  assert.equal(todayDateKey(instant, "America/Halifax"), "2026-12-05");
  assert.equal(todayDateKey(instant, "Asia/Shanghai"), "2026-12-06");
  assert.equal(localDayStartMs("2026-12-06", "Asia/Shanghai"), Date.UTC(2026, 11, 5, 16));
  const shanghaiNine = zonedPartsToUtcMs({ year: 2026, month: 12, day: 6, hour: 9, minute: 15, second: 0 }, "Asia/Shanghai");
  assert.equal(shanghaiNine, Date.UTC(2026, 11, 6, 1, 15));
  assert.equal(getZonedParts(shanghaiNine, "America/Halifax").hour, 21);
  assert.equal(getTimeZoneShortOffset("America/Halifax", new Date(Date.UTC(2026, 0, 15))), "GMT-4");
  assert.equal(getTimeZoneShortOffset("America/Halifax", new Date(Date.UTC(2026, 6, 15))), "GMT-3");
  assert.equal(getTimeZoneShortOffset("Asia/Kathmandu", new Date(instant)), "GMT+5:45");
});
