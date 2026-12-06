import assert from "node:assert/strict";
import test from "node:test";
import {
  formatTimeZoneMetaLine,
  getCityCoordinates,
  getTimeZoneCode,
  searchTimeZoneCatalog,
} from "../src/timeZoneCatalog";

test("formatTimeZoneMetaLine starts with UTC, includes code, and includes IANA identifier", () => {
  const winterUtc = Date.UTC(2026, 0, 15, 12, 0, 0);
  const summerUtc = Date.UTC(2026, 6, 15, 12, 0, 0);

  assert.equal(
    formatTimeZoneMetaLine("Asia/Shanghai", winterUtc),
    "UTC+8 · CST · Asia/Shanghai",
  );
  assert.equal(
    formatTimeZoneMetaLine("Asia/Tokyo", winterUtc),
    "UTC+9 · JST · Asia/Tokyo",
  );
  assert.equal(
    formatTimeZoneMetaLine("America/Los_Angeles", winterUtc),
    "UTC−8 · PST · America/Los_Angeles",
  );
  assert.equal(
    formatTimeZoneMetaLine("America/Los_Angeles", summerUtc),
    "UTC−7 · PDT · America/Los_Angeles",
  );
  assert.equal(
    formatTimeZoneMetaLine("Europe/London", winterUtc),
    "UTC+0 · GMT · Europe/London",
  );
  assert.equal(formatTimeZoneMetaLine("UTC", winterUtc), "UTC+0 · UTC");
  assert.equal(getTimeZoneCode("Asia/Shanghai", winterUtc), "CST");
});

test("searchTimeZoneCatalog filters by UTC offset band and provides coordinates", () => {
  const now = Date.UTC(2026, 0, 15, 12, 0, 0);
  const utc8 = searchTimeZoneCatalog("", "zh-CN", now, { offsetHourFilter: 8 });
  assert.ok(utc8.length > 0);
  assert.ok(utc8.every((item) => Math.round(item.offsetMinutes / 60) === 8));

  const shenzhen = utc8.find((item) => item.timeZone === "Asia/Shanghai");
  assert.ok(shenzhen);
  assert.equal(shenzhen.title, "中国 / 深圳");
  assert.equal(shenzhen.metaLine, "UTC+8 · CST · Asia/Shanghai");
  assert.deepEqual(getCityCoordinates("Asia/Shanghai"), {
    lon: 114.06,
    lat: 22.54,
  });

  const byAlias = searchTimeZoneCatalog("Asia/Shenzhen", "en-US", now);
  assert.equal(byAlias[0]?.timeZone, "Asia/Shanghai");

  const defaultList = searchTimeZoneCatalog("", "zh-CN", now);
  assert.ok(defaultList.length >= 20);
  for (let i = 1; i < defaultList.length; i += 1) {
    assert.ok(
      defaultList[i - 1]!.offsetMinutes <= defaultList[i]!.offsetMinutes,
      `expected non-decreasing UTC offset at index ${i}`,
    );
  }
});
