import assert from "node:assert/strict";
import test from "node:test";
import { getLaneDefaultTitle, searchTimeZoneCatalog } from "../src/worldtime/catalog";
import {
  WORLDTIME_STORAGE_KEY,
  buildCenteredNowViewStartUtc,
  buildHomeDayStartUtc,
  buildLaneCells,
  clampDayNightContrast,
  clampInfoWidth,
  clampMapHeight,
  clampVisibleHours,
  computeColumnOverlap,
  computeTerminatorPoints,
  computeZoomedViewStartUtc,
  createDefaultState,
  createSelectionFromCols,
  formatCellHour,
  formatFullDateLabel,
  formatLaneDateLabel,
  formatRelativeOffset,
  formatSelectionCopyText,
  formatUtcOffset,
  getNowFraction,
  getOffsetMinutes,
  getSelectionBoundsUtc,
  getSolarPosition,
  loadWorldTimeState,
  reorderLanes,
  saveWorldTimeState,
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

test("default lanes always include China / Shenzhen regardless of system timezone", () => {
  for (const sysZone of ["America/New_York", "Europe/London", "Asia/Shanghai", "UTC"]) {
    const state = createDefaultState(sysZone);
    assert.equal(state.lanes.length, 4);
    assert.ok(
      state.lanes.some((lane) => lane.timeZone === "Asia/Shanghai"),
      `expected Asia/Shanghai in defaults for ${sysZone}`,
    );
  }
  assert.equal(getLaneDefaultTitle("Asia/Shanghai", "zh-CN"), "中国 / 深圳");
  assert.equal(getLaneDefaultTitle("Asia/Shanghai", "en-US"), "China / Shenzhen");
});

test("buildLaneCells handles cross-day boundaries, DST transitions, and variable spans", () => {
  const utcStart = buildHomeDayStartUtc("2026-06-15", "UTC");
  const tokyoCells = buildLaneCells("Asia/Tokyo", "2026-06-15", utcStart, 24);
  assert.equal(tokyoCells.length, 24);
  assert.equal(tokyoCells[0].hour, 9);
  assert.equal(tokyoCells[0].dayDelta, 0);
  assert.equal(tokyoCells[14].hour, 23);
  assert.equal(tokyoCells[15].hour, 0);
  assert.equal(tokyoCells[15].dateKey, "2026-06-16");
  assert.equal(tokyoCells[15].dayDelta, 1);
  assert.equal(tokyoCells[15].isMidnight, true);
  assert.equal(tokyoCells[15].isDayChange, true);

  for (const span of [12, 48, 72]) {
    const cells = buildLaneCells("UTC", "2026-06-15", utcStart, span);
    assert.equal(cells.length, span);
    const overlap = computeColumnOverlap([cells], span);
    assert.equal(overlap.length, span);
  }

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

test("zoom anchoring keeps pointer hour aligned and clamps bounds", () => {
  const start = Date.UTC(2026, 5, 15, 0, 0, 0);
  const zoomedIn = computeZoomedViewStartUtc(start, 24, 20, 0.5);
  assert.equal(zoomedIn, start + 2 * 3_600_000);
  assert.equal(zoomedIn + 10 * 3_600_000, start + 12 * 3_600_000);

  const zoomedOut = computeZoomedViewStartUtc(start, 24, 48, 0.25);
  assert.equal(zoomedOut, start - 6 * 3_600_000);

  assert.equal(clampVisibleHours(4), 12);
  assert.equal(clampVisibleHours(120), 72);
  assert.equal(clampDayNightContrast(-10), 0);
  assert.equal(clampDayNightContrast(150), 100);
  assert.equal(clampInfoWidth(100), 190);
  assert.equal(clampInfoWidth(600), 420);
  assert.equal(clampInfoWidth(312.6), 313);
});

test("computeColumnOverlap classifies shared working hours accurately", () => {
  const startUtc = buildHomeDayStartUtc("2026-06-15", "UTC");
  const shanghai = buildLaneCells("Asia/Shanghai", "2026-06-15", startUtc); // UTC+8 -> 01..09 UTC
  const london = buildLaneCells("Europe/London", "2026-06-15", startUtc); // UTC+1 -> 08..16 UTC
  const berlin = buildLaneCells("Europe/Berlin", "2026-06-15", startUtc); // UTC+2 -> 07..15 UTC
  const overlap2 = computeColumnOverlap([london, berlin]);

  assert.equal(overlap2[10].quality, "all");
  assert.equal(overlap2[10].workCount, 2);
  assert.equal(overlap2[10].workRatio, 1);
  assert.equal(overlap2[7].quality, "partial");
  assert.equal(overlap2[7].workCount, 1);
  assert.equal(overlap2[2].quality, "none");
  assert.equal(overlap2[2].workCount, 0);

  const overlap3 = computeColumnOverlap([shanghai, london, berlin]);
  assert.equal(overlap3[8].quality, "all");
  assert.equal(overlap3[10].quality, "high");
  assert.equal(overlap3[10].workCount, 2);
  assert.equal(overlap3[2].quality, "partial");
  assert.equal(overlap3[2].workCount, 1);
  assert.equal(overlap3[18].quality, "none");
});

test("buildCenteredNowViewStartUtc positions now near 38% and zh date label has space before weekday", () => {
  const sampleNow = Date.UTC(2026, 11, 6, 5, 25, 0);
  for (const span of [16, 24, 48]) {
    const viewStart = buildCenteredNowViewStartUtc(sampleNow, "Asia/Shanghai", span);
    const frac = getNowFraction(sampleNow, viewStart, span);
    assert.ok(frac !== null);
    const ratio = frac / span;
    assert.ok(ratio >= 0.33 && ratio <= 0.43, `expected ~0.38 ratio for ${span}h, got ${ratio}`);
  }

  const zhFullDate = formatFullDateLabel("2026-12-06", "zh-CN");
  assert.match(zhFullDate, /\d+日\s+周/);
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

test("selection bounds, weekday formatting, and copy text produce expected output", () => {
  const startUtc = buildHomeDayStartUtc("2026-06-15", "UTC");
  const sel = createSelectionFromCols(9, 10, startUtc);
  const bounds = getSelectionBoundsUtc({
    startUtcMs: sel.startUtcMs,
    endUtcMs: sel.endUtcMs + 30 * 60_000,
  });
  assert.equal(bounds.endUtcMs - bounds.startUtcMs, 2.5 * 3_600_000);

  assert.deepEqual(formatCellHour(0, 0, "24h"), { primary: "00" });
  assert.deepEqual(formatCellHour(14, 30, "24h"), { primary: "14:30" });
  assert.deepEqual(formatCellHour(0, 0, "12h"), { primary: "12", suffix: "a" });
  assert.deepEqual(formatCellHour(15, 0, "12h"), { primary: "3", suffix: "p" });

  assert.equal(formatLaneDateLabel("2026-06-15", "en-US", false), "Jun 15");
  assert.equal(formatLaneDateLabel("2026-06-15", "en-US", true), "Mon, Jun 15");
  assert.match(formatLaneDateLabel("2026-06-15", "zh-CN", true), /周一|星期一/);
  assert.doesNotMatch(formatLaneDateLabel("2026-06-15", "zh-CN", false), /周一|星期一/);

  assert.equal(getNowFraction(startUtc + 6.5 * 3_600_000, startUtc, 24), 6.5);
  assert.equal(getNowFraction(startUtc + 30 * 3_600_000, startUtc, 48), 30);
  assert.equal(getNowFraction(startUtc - 1000, startUtc, 24), null);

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
    (lane) => (lane.id === "utc" ? "UTC" : "China / Shenzhen"),
  );
  assert.match(summary, /UTC \*: Jun 15 09:00 – 11:00 \(UTC\)/);
  assert.match(summary, /China \/ Shenzhen: Jun 15 17:00 – 19:00/);
});

test("catalog search matches English, Chinese, abbreviations, and UTC offsets", () => {
  const now = Date.UTC(2026, 6, 15, 12, 0, 0);
  const zhShenzhen = searchTimeZoneCatalog("深圳", "zh-CN", now);
  const shanghai = zhShenzhen.find((item) => item.timeZone === "Asia/Shanghai");
  assert.ok(shanghai);
  assert.equal(shanghai.title, "中国 / 深圳");
  assert.equal(shanghai.metaLine, "UTC+8 · CST · Asia/Shanghai");

  const tokyoJst = searchTimeZoneCatalog("jst", "en-US", now);
  assert.ok(tokyoJst.some((item) => item.timeZone === "Asia/Tokyo"));

  const sf = searchTimeZoneCatalog("san francisco", "en-US", now);
  assert.equal(sf[0]?.timeZone, "America/Los_Angeles");
  assert.match(sf[0]!.metaLine, /^UTC−\d+ · P[SD]T · America\/Los_Angeles$/);

  const utc8 = searchTimeZoneCatalog("UTC+8", "en-US", now);
  assert.ok(utc8.some((item) => item.offsetMinutes === 480));

  const filtered = searchTimeZoneCatalog("", "en-US", now, { offsetHourFilter: 9 });
  assert.ok(filtered.some((item) => item.timeZone === "Asia/Tokyo"));
  assert.ok(filtered.every((item) => Math.round(item.offsetMinutes / 60) === 9));
});

test("state persistence validates settings and recovers from corrupted storage", () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };

  saveWorldTimeState(storage, {
    lanes: [
      { id: "ny", timeZone: "America/New_York", customLabel: "NYC HQ" },
      { id: "tyo", timeZone: "Asia/Tokyo" },
    ],
    homeId: "tyo",
    hourFormat: "12h",
    showOverlap: false,
    dayNightContrast: 85,
    showWeekday: false,
    showWorldMap: false,
    softTerminator: true,
    mapHeight: 360,
    visibleHours: 36,
    infoWidth: 320,
  });

  const loaded = loadWorldTimeState(storage, "UTC");
  assert.equal(loaded.lanes.length, 2);
  assert.equal(loaded.lanes[0].customLabel, "NYC HQ");
  assert.equal(loaded.homeId, "tyo");
  assert.equal(loaded.hourFormat, "12h");
  assert.equal(loaded.showOverlap, false);
  assert.equal(loaded.dayNightContrast, 85);
  assert.equal(loaded.showWeekday, false);
  assert.equal(loaded.showWorldMap, false);
  assert.equal(loaded.softTerminator, true);
  assert.equal(loaded.mapHeight, 360);
  assert.equal(loaded.visibleHours, 36);
  assert.equal(loaded.infoWidth, 320);

  map.set(WORLDTIME_STORAGE_KEY, "{broken json");
  const recovered = loadWorldTimeState(storage, "Europe/London");
  assert.equal(recovered.lanes[0].timeZone, "Europe/London");
  assert.ok(recovered.lanes.some((l) => l.timeZone === "Asia/Shanghai"));
  assert.equal(recovered.dayNightContrast, 60);
  assert.equal(recovered.showWeekday, true);
  assert.equal(recovered.showWorldMap, true);
  assert.equal(recovered.softTerminator, false);
  assert.equal(recovered.mapHeight, 240);
  assert.equal(recovered.visibleHours, 24);
  assert.equal(recovered.infoWidth, 260);
  assert.equal(clampMapHeight(40), 120);
  assert.equal(clampMapHeight(900), 560);
  assert.equal(clampMapHeight(Number.NaN), 240);
});

test("solar position and terminator curve track seasons and equinoxes accurately", () => {
  const summerNoon = Date.UTC(2026, 5, 21, 12, 0, 0);
  const summerSolar = getSolarPosition(summerNoon);
  assert.ok(summerSolar.declinationDeg > 23 && summerSolar.declinationDeg < 23.6);
  assert.ok(Math.abs(summerSolar.subsolarLonDeg) < 5);

  const summerTerm = computeTerminatorPoints(summerNoon, 2);
  assert.equal(summerTerm.nightSide, "south");
  assert.equal(summerTerm.points.length, 181);
  assert.ok(summerTerm.points.every((p) => Number.isFinite(p.lat) && p.lat >= -90 && p.lat <= 90));

  const winterMidnight = Date.UTC(2026, 11, 21, 0, 0, 0);
  const winterSolar = getSolarPosition(winterMidnight);
  assert.ok(winterSolar.declinationDeg < -23 && winterSolar.declinationDeg > -23.6);
  assert.ok(Math.abs(winterSolar.subsolarLonDeg) > 175);

  const winterTerm = computeTerminatorPoints(winterMidnight, 2);
  assert.equal(winterTerm.nightSide, "north");

  const equinox = Date.UTC(2026, 2, 20, 14, 46, 0);
  const eqTerm = computeTerminatorPoints(equinox, 2);
  assert.equal(eqTerm.points.length, 181);
  assert.ok(eqTerm.points.every((p) => Number.isFinite(p.lat)));
});
