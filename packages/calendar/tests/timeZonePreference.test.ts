import assert from "node:assert/strict";
import test from "node:test";
import { parseTimeZonePreference, readTimeZonePreference, saveTimeZonePreference, TIME_ZONE_PREF_KEY } from "../src/timeZonePreference";
import { getTimeZoneShortOffset, getZonedParts, localDayStartMs, todayDateKey, zonedPartsToUtcMs } from "../src/time";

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
