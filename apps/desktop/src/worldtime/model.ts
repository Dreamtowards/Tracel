import {
  addDaysToDateKey,
  diffDateKeys,
  formatDateKey,
  getLocalTimeZone,
  getZonedParts,
  parseDateKey,
  todayDateKey,
  zonedPartsToUtcMs,
} from "@tracel/calendar/time";

export interface WorldTimeLane {
  id: string;
  timeZone: string;
  customLabel?: string;
}

export type HourFormat = "24h" | "12h";

export interface WorldTimeState {
  lanes: WorldTimeLane[];
  homeId: string;
  hourFormat: HourFormat;
  showOverlap: boolean;
  dayNightContrast: number;
  showWeekday: boolean;
  showWorldMap: boolean;
  softTerminator: boolean;
  mapHeight: number;
  visibleHours: number;
  infoWidth: number;
}

export type TimeOfDayBand = "night" | "twilight" | "work";

export interface LaneHourCell {
  colIndex: number;
  utcMs: number;
  hour: number;
  minute: number;
  dateKey: string;
  dayDelta: number;
  isMidnight: boolean;
  isDayChange: boolean;
  band: TimeOfDayBand;
  isDstTransition: boolean;
}

export interface TimeSelection {
  startUtcMs: number;
  endUtcMs: number;
}

export interface ColumnOverlap {
  workCount: number;
  awakeCount: number;
  total: number;
  workRatio: number;
  quality: "all" | "high" | "partial" | "none";
}

export const WORLDTIME_STORAGE_KEY = "tracel.worldtime.v1";
export const MIN_VISIBLE_HOURS = 12;
export const MAX_VISIBLE_HOURS = 72;
export const DEFAULT_VISIBLE_HOURS = 24;
export const DEFAULT_DAY_NIGHT_CONTRAST = 60;
export const DEFAULT_NOW_ANCHOR_RATIO = 0.38;
export const MIN_INFO_WIDTH = 190;
export const MAX_INFO_WIDTH = 420;
export const DEFAULT_INFO_WIDTH = 260;
export const MIN_MAP_HEIGHT = 120;
export const MAX_MAP_HEIGHT = 560;
export const DEFAULT_MAP_HEIGHT = 240;

const DEFAULT_CANDIDATE_ZONES = [
  "Asia/Shanghai",
  "America/New_York",
  "Europe/London",
  "Asia/Tokyo",
  "UTC",
];

export function clampInfoWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_INFO_WIDTH;
  return Math.max(MIN_INFO_WIDTH, Math.min(MAX_INFO_WIDTH, Math.round(width)));
}

export function clampMapHeight(height: number): number {
  if (!Number.isFinite(height)) return DEFAULT_MAP_HEIGHT;
  return Math.max(MIN_MAP_HEIGHT, Math.min(MAX_MAP_HEIGHT, Math.round(height)));
}

export function clampVisibleHours(hours: number): number {
  if (!Number.isFinite(hours)) return DEFAULT_VISIBLE_HOURS;
  return Math.max(
    MIN_VISIBLE_HOURS,
    Math.min(MAX_VISIBLE_HOURS, Math.round(hours)),
  );
}

export function clampDayNightContrast(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DAY_NIGHT_CONTRAST;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function getOffsetMinutes(timeZone: string, utcMs: number): number {
  const parts = getZonedParts(utcMs, timeZone);
  const zonedAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0,
  );
  const utcSecondsMs = Math.floor(utcMs / 1000) * 1000;
  return Math.round((zonedAsUtc - utcSecondsMs) / 60_000);
}

export function formatUtcOffset(offsetMinutes: number): string {
  if (offsetMinutes === 0) return "UTC+0";
  const sign = offsetMinutes > 0 ? "+" : "−";
  const abs = Math.abs(offsetMinutes);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  return mins === 0
    ? `UTC${sign}${hours}`
    : `UTC${sign}${hours}:${String(mins).padStart(2, "0")}`;
}

export function formatRelativeOffset(
  laneOffsetMin: number,
  homeOffsetMin: number,
): string {
  const diff = laneOffsetMin - homeOffsetMin;
  if (diff === 0) return "±0h";
  const sign = diff > 0 ? "+" : "−";
  const abs = Math.abs(diff);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  if (mins === 0) return `${sign}${hours}h`;
  if (mins === 30) return `${sign}${hours}.5h`;
  return `${sign}${hours}h${String(mins).padStart(2, "0")}m`;
}

export function getTimeZoneAbbr(timeZone: string, utcMs: number): string {
  if (timeZone === "UTC") return "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(new Date(utcMs));
    const value = parts.find((part) => part.type === "timeZoneName")?.value ?? "";
    if (!value) return formatUtcOffset(getOffsetMinutes(timeZone, utcMs));
    return value.replace("GMT", "UTC");
  } catch {
    return "UTC";
  }
}

export function classifyTimeBand(hour: number): TimeOfDayBand {
  if (hour >= 9 && hour <= 17) return "work";
  if ((hour >= 6 && hour <= 8) || (hour >= 18 && hour <= 21)) return "twilight";
  return "night";
}

export function buildHomeDayStartUtc(
  dateKey: string,
  homeTimeZone: string,
): number {
  const { year, month, day } = parseDateKey(dateKey);
  return zonedPartsToUtcMs(
    { year, month, day, hour: 0, minute: 0, second: 0 },
    homeTimeZone,
  );
}

export function buildCenteredNowViewStartUtc(
  nowMs: number,
  homeTimeZone: string,
  visibleHours: number = DEFAULT_VISIBLE_HOURS,
  anchorRatio: number = DEFAULT_NOW_ANCHOR_RATIO,
): number {
  const nowParts = getZonedParts(nowMs, homeTimeZone);
  const homeHourStartUtc = zonedPartsToUtcMs(
    {
      year: nowParts.year,
      month: nowParts.month,
      day: nowParts.day,
      hour: nowParts.hour,
      minute: 0,
      second: 0,
    },
    homeTimeZone,
  );
  const minuteFrac = (nowMs - homeHourStartUtc) / 3_600_000;
  const hoursBefore = Math.round(
    clampVisibleHours(visibleHours) * anchorRatio - minuteFrac,
  );
  return homeHourStartUtc - hoursBefore * 3_600_000;
}

export function buildLaneCells(
  laneTimeZone: string,
  homeDateKey: string,
  viewStartUtc: number,
  visibleHours: number = DEFAULT_VISIBLE_HOURS,
): LaneHourCell[] {
  const count = clampVisibleHours(visibleHours);
  const cells: LaneHourCell[] = [];
  let prevOffset: number | null = null;
  let prevDateKey: string | null = null;

  for (let colIndex = 0; colIndex < count; colIndex += 1) {
    const utcMs = viewStartUtc + colIndex * 3_600_000;
    const parts = getZonedParts(utcMs, laneTimeZone);
    const dateKey = formatDateKey(parts.year, parts.month, parts.day);
    const dayDelta = diffDateKeys(dateKey, homeDateKey);
    const offset = getOffsetMinutes(laneTimeZone, utcMs);
    const isMidnight = parts.hour === 0 && parts.minute < 60;
    const isDayChange =
      prevDateKey !== null
        ? dateKey !== prevDateKey
        : parts.hour === 0 && parts.minute === 0;
    const isDstTransition = prevOffset !== null && offset !== prevOffset;

    cells.push({
      colIndex,
      utcMs,
      hour: parts.hour,
      minute: parts.minute,
      dateKey,
      dayDelta,
      isMidnight,
      isDayChange,
      band: classifyTimeBand(parts.hour),
      isDstTransition,
    });

    prevOffset = offset;
    prevDateKey = dateKey;
  }

  return cells;
}

export function computeColumnOverlap(
  lanesCells: LaneHourCell[][],
  visibleHours?: number,
): ColumnOverlap[] {
  const total = lanesCells.length;
  const cols = lanesCells[0]?.length ?? clampVisibleHours(visibleHours ?? DEFAULT_VISIBLE_HOURS);
  return Array.from({ length: cols }, (_, colIndex) => {
    if (total === 0) {
      return { workCount: 0, awakeCount: 0, total: 0, workRatio: 0, quality: "none" };
    }
    let workCount = 0;
    let awakeCount = 0;
    for (const row of lanesCells) {
      const cell = row[colIndex];
      if (!cell) continue;
      if (cell.hour >= 9 && cell.hour <= 17) workCount += 1;
      if (cell.hour >= 7 && cell.hour <= 21) awakeCount += 1;
    }
    const workRatio = total > 0 ? workCount / total : 0;
    const quality: ColumnOverlap["quality"] =
      workCount === total
        ? "all"
        : workCount >= Math.max(2, Math.ceil(total * 0.5))
          ? "high"
          : workCount >= 1
            ? "partial"
            : "none";
    return { workCount, awakeCount, total, workRatio, quality };
  });
}

export function getNowFraction(
  nowMs: number,
  viewStartUtc: number,
  visibleHours: number = DEFAULT_VISIBLE_HOURS,
): number | null {
  const hours = clampVisibleHours(visibleHours);
  const elapsedHours = (nowMs - viewStartUtc) / 3_600_000;
  if (elapsedHours < 0 || elapsedHours >= hours) return null;
  return elapsedHours;
}

export function computeZoomedViewStartUtc(
  viewStartUtc: number,
  oldHours: number,
  newHours: number,
  anchorRatio: number,
): number {
  const clampedRatio = Math.max(0, Math.min(1, anchorRatio));
  const deltaHours = Math.round(clampedRatio * (oldHours - newHours));
  return viewStartUtc + deltaHours * 3_600_000;
}

export function reorderLanes(
  lanes: WorldTimeLane[],
  fromIndex: number,
  toIndex: number,
): WorldTimeLane[] {
  if (lanes.length <= 1) return lanes;
  const clampedFrom = Math.max(0, Math.min(lanes.length - 1, fromIndex));
  const clampedTo = Math.max(0, Math.min(lanes.length - 1, toIndex));
  if (clampedFrom === clampedTo) return lanes;
  const next = lanes.slice();
  const [moved] = next.splice(clampedFrom, 1);
  next.splice(clampedTo, 0, moved);
  return next;
}

export function formatTimeClock(
  hour: number,
  minute: number,
  format: HourFormat,
): string {
  const h24 = ((hour % 24) + 24) % 24;
  const mm = String(minute).padStart(2, "0");
  if (format === "24h") {
    return `${String(h24).padStart(2, "0")}:${mm}`;
  }
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mm} ${period}`;
}

export function formatCellHour(
  hour: number,
  minute: number,
  format: HourFormat,
): { primary: string; suffix?: string } {
  const h24 = ((hour % 24) + 24) % 24;
  const hasMin = minute !== 0;
  const minPart = hasMin ? `:${String(minute).padStart(2, "0")}` : "";
  if (format === "24h") {
    return {
      primary: hasMin ? `${h24}${minPart}` : String(h24).padStart(2, "0"),
    };
  }
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const suffix = h24 >= 12 ? "p" : "a";
  return {
    primary: `${h12}${minPart}`,
    suffix,
  };
}

export function formatShortMonthDay(dateKey: string, locale: string): string {
  const { year, month, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).format(dt);
}

export function formatWeekdayShort(dateKey: string, locale: string): string {
  const { year, month, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: "short",
  }).format(dt);
}

export function formatLaneDateLabel(
  dateKey: string,
  locale: string,
  showWeekday: boolean,
): string {
  const datePart = formatShortMonthDay(dateKey, locale);
  if (!showWeekday) return datePart;
  const weekday = formatWeekdayShort(dateKey, locale);
  return locale.startsWith("zh")
    ? `${datePart} ${weekday}`
    : `${weekday}, ${datePart}`;
}

export function formatFullDateLabel(dateKey: string, locale: string): string {
  const { year, month, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (locale.startsWith("zh")) {
    const dateStr = new Intl.DateTimeFormat(locale, {
      timeZone: "UTC",
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(dt);
    const weekdayStr = new Intl.DateTimeFormat(locale, {
      timeZone: "UTC",
      weekday: "short",
    }).format(dt);
    return `${dateStr} ${weekdayStr}`;
  }
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(dt);
}

export function createSelectionFromCols(
  anchorCol: number,
  currentCol: number,
  viewStartUtc: number,
): TimeSelection {
  const minCol = Math.min(anchorCol, currentCol);
  const maxCol = Math.max(anchorCol, currentCol);
  return {
    startUtcMs: viewStartUtc + minCol * 3_600_000,
    endUtcMs: viewStartUtc + (maxCol + 1) * 3_600_000,
  };
}

export function getSelectionBoundsUtc(
  selection: TimeSelection,
): { startUtcMs: number; endUtcMs: number } {
  const startUtcMs = selection.startUtcMs;
  const endUtcMs = Math.max(startUtcMs + 15 * 60_000, selection.endUtcMs);
  return { startUtcMs, endUtcMs };
}

export function formatDurationMinutes(minutes: number, locale: string): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (locale.startsWith("zh")) {
    if (h > 0 && m > 0) return `${h} 小时 ${m} 分钟`;
    if (h > 0) return `${h} 小时`;
    return `${m} 分钟`;
  }
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export function formatSelectionCopyText(
  lanes: WorldTimeLane[],
  homeId: string,
  startUtcMs: number,
  endUtcMs: number,
  hourFormat: HourFormat,
  locale: string,
  getDisplayName: (lane: WorldTimeLane) => string,
): string {
  return lanes
    .map((lane) => {
      const start = getZonedParts(startUtcMs, lane.timeZone);
      const end = getZonedParts(endUtcMs, lane.timeZone);
      const startDateKey = formatDateKey(start.year, start.month, start.day);
      const endDateKey = formatDateKey(end.year, end.month, end.day);
      const startTime = formatTimeClock(start.hour, start.minute, hourFormat);
      const endTime = formatTimeClock(end.hour, end.minute, hourFormat);
      const startDate = formatShortMonthDay(startDateKey, locale);
      const endDate =
        endDateKey !== startDateKey
          ? ` (${formatShortMonthDay(endDateKey, locale)})`
          : "";
      const abbr = getTimeZoneAbbr(lane.timeZone, startUtcMs);
      const marker = lane.id === homeId ? " *" : "";
      return `${getDisplayName(lane)}${marker}: ${startDate} ${startTime} – ${endTime}${endDate} (${abbr})`;
    })
    .join("\n");
}

export function makeLaneId(timeZone: string, existingIds: Set<string>): string {
  const base = timeZone.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  if (!existingIds.has(base)) return base;
  let suffix = 2;
  while (existingIds.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

export interface SolarPosition {
  declinationDeg: number;
  subsolarLonDeg: number;
}

export interface TerminatorData {
  points: Array<{ lon: number; lat: number }>;
  nightSide: "north" | "south";
}

export function getSolarPosition(utcMs: number): SolarPosition {
  const jd = utcMs / 86_400_000 + 2440587.5;
  const n = jd - 2451545.0;
  const meanLonDeg = ((280.46 + 0.9856474 * n) % 360 + 360) % 360;
  const meanAnomalyRad =
    ((((357.528 + 0.9856003 * n) % 360) + 360) % 360) * (Math.PI / 180);
  const eclipticLonRad =
    (meanLonDeg +
      1.915 * Math.sin(meanAnomalyRad) +
      0.02 * Math.sin(2 * meanAnomalyRad)) *
    (Math.PI / 180);
  const obliquityRad = (23.439 - 0.0000004 * n) * (Math.PI / 180);

  const sinDec = Math.sin(obliquityRad) * Math.sin(eclipticLonRad);
  const declinationDeg = Math.asin(Math.max(-1, Math.min(1, sinDec))) * (180 / Math.PI);

  const raRad = Math.atan2(
    Math.cos(obliquityRad) * Math.sin(eclipticLonRad),
    Math.cos(eclipticLonRad),
  );
  const raDeg = ((raRad * 180) / Math.PI + 360) % 360;
  const gmstDeg = ((280.46061837 + 360.98564736629 * n) % 360 + 360) % 360;
  const subsolarLonDeg = (((raDeg - gmstDeg) % 360) + 540) % 360 - 180;

  return { declinationDeg, subsolarLonDeg };
}

export function computeTerminatorPoints(
  utcMs: number,
  stepDeg = 2,
): TerminatorData {
  const { declinationDeg, subsolarLonDeg } = getSolarPosition(utcMs);
  const safeDecDeg =
    Math.abs(declinationDeg) < 0.05
      ? declinationDeg >= 0
        ? 0.05
        : -0.05
      : declinationDeg;
  const tanDec = Math.tan((safeDecDeg * Math.PI) / 180);
  const nightSide: "north" | "south" = declinationDeg >= 0 ? "south" : "north";
  const points: Array<{ lon: number; lat: number }> = [];

  for (let lon = -180; lon <= 180; lon += stepDeg) {
    const haRad = ((lon - subsolarLonDeg) * Math.PI) / 180;
    const lat = Math.atan(-Math.cos(haRad) / tanDec) * (180 / Math.PI);
    points.push({ lon, lat });
  }
  if (points[points.length - 1]?.lon !== 180) {
    const haRad = ((180 - subsolarLonDeg) * Math.PI) / 180;
    const lat = Math.atan(-Math.cos(haRad) / tanDec) * (180 / Math.PI);
    points.push({ lon: 180, lat });
  }

  return { points, nightSide };
}

export function createDefaultState(
  systemTimeZone: string = getLocalTimeZone(),
): WorldTimeState {
  const homeZone = isValidTimeZone(systemTimeZone) ? systemTimeZone : "UTC";
  const usedIds = new Set<string>();
  const usedZones = new Set<string>([homeZone]);
  const homeId = makeLaneId(homeZone, usedIds);
  usedIds.add(homeId);

  const lanes: WorldTimeLane[] = [{ id: homeId, timeZone: homeZone }];
  for (const candidate of DEFAULT_CANDIDATE_ZONES) {
    if (lanes.length >= 4) break;
    if (usedZones.has(candidate) || !isValidTimeZone(candidate)) continue;
    usedZones.add(candidate);
    const id = makeLaneId(candidate, usedIds);
    usedIds.add(id);
    lanes.push({ id, timeZone: candidate });
  }

  return {
    lanes,
    homeId,
    hourFormat: "24h",
    showOverlap: true,
    dayNightContrast: DEFAULT_DAY_NIGHT_CONTRAST,
    showWeekday: true,
    showWorldMap: true,
    softTerminator: false,
    mapHeight: DEFAULT_MAP_HEIGHT,
    visibleHours: DEFAULT_VISIBLE_HOURS,
    infoWidth: DEFAULT_INFO_WIDTH,
  };
}

export function loadWorldTimeState(
  storage: Pick<Storage, "getItem"> | null | undefined,
  systemTimeZone: string = getLocalTimeZone(),
): WorldTimeState {
  const fallback = createDefaultState(systemTimeZone);
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(WORLDTIME_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<WorldTimeState>;
    if (!Array.isArray(parsed.lanes) || parsed.lanes.length === 0) return fallback;
    const seenIds = new Set<string>();
    const lanes: WorldTimeLane[] = [];
    for (const item of parsed.lanes) {
      if (!item || typeof item !== "object") continue;
      if (typeof item.timeZone !== "string" || !isValidTimeZone(item.timeZone)) {
        continue;
      }
      const id =
        typeof item.id === "string" && item.id && !seenIds.has(item.id)
          ? item.id
          : makeLaneId(item.timeZone, seenIds);
      seenIds.add(id);
      const customLabel =
        typeof item.customLabel === "string" && item.customLabel.trim()
          ? item.customLabel.trim()
          : undefined;
      lanes.push({ id, timeZone: item.timeZone, customLabel });
    }
    if (lanes.length === 0) return fallback;
    const homeId =
      typeof parsed.homeId === "string" &&
      lanes.some((lane) => lane.id === parsed.homeId)
        ? parsed.homeId
        : lanes[0].id;
    const hourFormat: HourFormat =
      parsed.hourFormat === "12h" ? "12h" : "24h";
    const showOverlap =
      typeof parsed.showOverlap === "boolean" ? parsed.showOverlap : true;
    const dayNightContrast =
      typeof parsed.dayNightContrast === "number"
        ? clampDayNightContrast(parsed.dayNightContrast)
        : DEFAULT_DAY_NIGHT_CONTRAST;
    const showWeekday =
      typeof parsed.showWeekday === "boolean" ? parsed.showWeekday : true;
    const showWorldMap =
      typeof parsed.showWorldMap === "boolean" ? parsed.showWorldMap : true;
    const softTerminator =
      typeof parsed.softTerminator === "boolean"
        ? parsed.softTerminator
        : false;
    const mapHeight =
      typeof parsed.mapHeight === "number"
        ? clampMapHeight(parsed.mapHeight)
        : DEFAULT_MAP_HEIGHT;
    const visibleHours =
      typeof parsed.visibleHours === "number"
        ? clampVisibleHours(parsed.visibleHours)
        : DEFAULT_VISIBLE_HOURS;
    const infoWidth =
      typeof parsed.infoWidth === "number"
        ? clampInfoWidth(parsed.infoWidth)
        : DEFAULT_INFO_WIDTH;

    return {
      lanes,
      homeId,
      hourFormat,
      showOverlap,
      dayNightContrast,
      showWeekday,
      showWorldMap,
      softTerminator,
      mapHeight,
      visibleHours,
      infoWidth,
    };
  } catch {
    return fallback;
  }
}

export function saveWorldTimeState(
  storage: Pick<Storage, "setItem"> | null | undefined,
  state: WorldTimeState,
): void {
  if (!storage) return;
  try {
    storage.setItem(WORLDTIME_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / restricted environment failures.
  }
}

export { addDaysToDateKey, todayDateKey };
