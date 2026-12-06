import assert from "node:assert/strict";
import test from "node:test";
import { searchTimeZoneCatalog } from "../src/worldtime/catalog";
import {
  buildHomeDayStartUtc,
  buildLaneCells,
  computeColumnOverlap,
  createDefaultState,
  formatCellHour,
  formatRelativeOffset,
  formatSelectionCopyText,
  formatUtcOffset,
  getNowFraction,
  getOffsetMinutes,
  getSelectionBoundsUtc,
  loadWorldTimeState,
  reorderLanes,
  saveWorldTimeState,
  WORLDTIME_STORAGE_KEY,
} from "../src/worldtime/model";

test("offset formatting supports positive, negative, zero, and fractional zones", () => {
  const summerUtc = Date.UTC(2026, 6, 15, 12, 0, 0);
  assert.equal(getOffsetMinutes("UTC", summerUtc), 0);
  assert.equal(getOffsetMinutes("Asia/Shanghai", summerUtc), 480);
  assert.equal(getOffsetMinutes("Asia/Kolkata", summerUtc), 330);
  assert.equal(getOffsetMinutes("Asia/Kathmandu", summerUtc), 345);
  assert.equal(getOffsetMinutes("America/New_York", summerUtc), -240);

  assert.equal(formatUtcOffset(0), "UTC+0");
  assert.equal(formatUtcOffset(480), "UTC+8");
  assert.equal(formatUtcOffset(330), "UTC+5:30");
  assert.equal(formatUtcOffset(-300), "UTC−5");

  assert.equal(formatRelativeOffset(480, 480), "±0h");
  assert.equal(formatRelativeOffset(480, -300), "+13h");
  assert.equal(formatRelativeOffset(-300, 480), "−13h");
  assert.equal(formatRelativeOffset(330, 0), "+5.5h");
  assert.equal(formatRelativeOffset(345, 0), "+5h45m");
});

test("buildLaneCells handles cross-day boundaries and DST transitions", () => {
  // Home in UTC on 2026-06-15: Asia/Tokyo (+9) starts at 09:00 and crosses midnight at col 15.
  const utcStart = buildHomeDayStartUtc("2026-06-15", "UTC");
  const tokyoCells = buildLaneCells("Asia/Tokyo", "2026-06-15", utcStart);
  assert.equal(tokyoCells.length, 24);
  assert.equal(tokyoCells[0].hour, 9);
  assert.equal(tokyoCells[0].dayDelta, 0);
  assert.equal(tokyoCells[14].hour, 23);
  assert.equal(tokyoCells[15].hour, 0);
  assert.equal(tokyoCells[15].dateKey, "2026-06-16");
  assert.equal(tokyoCells[15].dayDelta, 1);
  assert.equal(tokyoCells[15].isMidnight, true);
  assert.equal(tokyoCells[15].isDayChange, true);

  // America/New_York springs forward on 2026-03-08 at 02:00 local (07:00 UTC).
  const dstSpringStart = buildHomeDayStartUtc("2026-03-08", "UTC");
  const nySpring = buildLaneCells("America/New_York", "2026-03-08", dstSpringStart);
  const transitionCell = nySpring.find((c) => c.isDstTransition);
  assert.ok(transitionCell, "expected DST spring-forward transition marker");
  assert.equal(transitionCell.hour, 3);

  // America/New_York falls back on 2026-11-01 at 02:00 EDT (06:00 UTC).
  const dstFallStart = buildHomeDayStartUtc("2026-11-01", "UTC");
  const nyFall = buildLaneCells("America/New_York", "2026-11-01", dstFallStart);
  const fallTransition = nyFall.find((c) => c.isDstTransition);
  assert.ok(fallTransition, "expected DST fall-back transition marker");
  assert.equal(fallTransition.hour, 1);
});

test("computeColumnOverlap classifies shared working hours accurately", () => {
  const startUtc = buildHomeDayStartUtc("2026-06-15", "UTC");
  const london = buildLaneCells("Europe/London", "2026-06-15", startUtc); // UTC+1 -> 09..17 UTC+1 = 08..16 UTC
  const berlin = buildLaneCells("Europe/Berlin", "2026-06-15", startUtc); // UTC+2 -> 09..17 UTC+2 = 07..15 UTC
  const overlap = computeColumnOverlap([london, berlin]);

  assert.equal(overlap[10].quality, "all");
  assert.equal(overlap[10].workCount, 2);
  assert.equal(overlap[2].quality, "none");
  assert.equal(overlap[2].workCount, 0);
});

test("reorderLanes moves items immutably and handles edge indices", () => {
  const lanes = [
    { id: "a", timeZone: "UTC" },
    { id: "b", timeZone: "Asia/Tokyo" },
    { id: "c", timeZone: "America/New_York" },
  ];
  assert.deepEqual(
    reorderLanes(lanes, 0, 2).map((l) => l.id),
    ["b", "c", "a"],
  );
  assert.deepEqual(
    reorderLanes(lanes, 2, 0).map((l) => l.id),
    ["c", "a", "b"],
  );
  assert.equal(reorderLanes(lanes, 1, 1), lanes);
  assert.deepEqual(
    reorderLanes(lanes, -5, 99).map((l) => l.id),
    ["b", "c", "a"],
  );
});

test("selection bounds, cell formatting, and copy text produce expected output", () => {
  const startUtc = buildHomeDayStartUtc("2026-06-15", "UTC");
  const bounds = getSelectionBoundsUtc(
    { startCol: 9, endCol: 10, startMinuteOffset: 0, endMinuteOffset: 30 },
    startUtc,
  );
  assert.equal(bounds.endUtcMs - bounds.startUtcMs, 2.5 * 3_600_000);

  assert.deepEqual(formatCellHour(0, 0, "24h"), { primary: "00" });
  assert.deepEqual(formatCellHour(14, 30, "24h"), { primary: "14:30" });
  assert.deepEqual(formatCellHour(0, 0, "12h"), { primary: "12", suffix: "a" });
  assert.deepEqual(formatCellHour(15, 0, "12h"), { primary: "3", suffix: "p" });

  assert.equal(getNowFraction(startUtc + 6.5 * 3_600_000, startUtc), 6.5);
  assert.equal(getNowFraction(startUtc - 1000, startUtc), null);

  const summary = formatSelectionCopyText(
    [
      { id: "utc", timeZone: "UTC" },
      { id: "sh", timeZone: "Asia/Shanghai" },
    ],
    "utc",
    startUtc + 9 * 3_600_000,
    startUtc + 11 * 3_600_000,
    "24h",
    "en-US",
    (lane) => (lane.id === "utc" ? "UTC" : "Beijing"),
  );
  assert.match(summary, /UTC \*: Jun 15 09:00 – 11:00 \(UTC\)/);
  assert.match(summary, /Beijing: Jun 15 17:00 – 19:00/);
});

test("catalog search matches English, Chinese, abbreviations, and UTC offsets", () => {
  const now = Date.UTC(2026, 6, 15, 12, 0, 0);
  const zhBeijing = searchTimeZoneCatalog("北京", "zh-CN", now);
  assert.ok(zhBeijing.some((item) => item.timeZone === "Asia/Shanghai"));

  const tokyoJst = searchTimeZoneCatalog("jst", "en-US", now);
  assert.ok(tokyoJst.some((item) => item.timeZone === "Asia/Tokyo"));

  const sf = searchTimeZoneCatalog("san francisco", "en-US", now);
  assert.equal(sf[0]?.timeZone, "America/Los_Angeles");

  const utc8 = searchTimeZoneCatalog("UTC+8", "en-US", now);
  assert.ok(utc8.some((item) => item.offsetMinutes === 480));
});

test("state persistence validates timezones and recovers from corrupted storage", () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };

  const defaults = createDefaultState("Asia/Shanghai");
  assert.equal(defaults.lanes.length, 4);
  assert.equal(defaults.lanes[0].timeZone, "Asia/Shanghai");

  saveWorldTimeState(storage, {
    lanes: [
      { id: "ny", timeZone: "America/New_York", customLabel: "NYC HQ" },
      { id: "tyo", timeZone: "Asia/Tokyo" },
    ],
    homeId: "tyo",
    hourFormat: "12h",
    showOverlap: false,
  });

  const loaded = loadWorldTimeState(storage, "UTC");
  assert.equal(loaded.lanes.length, 2);
  assert.equal(loaded.lanes[0].customLabel, "NYC HQ");
  assert.equal(loaded.homeId, "tyo");
  assert.equal(loaded.hourFormat, "12h");
  assert.equal(loaded.showOverlap, false);

  map.set(WORLDTIME_STORAGE_KEY, "{broken json");
  const recovered = loadWorldTimeState(storage, "Europe/London");
  assert.equal(recovered.lanes[0].timeZone, "Europe/London");

  map.set(
    WORLDTIME_STORAGE_KEY,
    JSON.stringify({
      lanes: [{ id: "bad", timeZone: "Mars/Olympus" }],
      homeId: "bad",
    }),
  );
  const recoveredInvalidZone = loadWorldTimeState(storage, "Europe/London");
  assert.equal(recoveredInvalidZone.lanes[0].timeZone, "Europe/London");
});
