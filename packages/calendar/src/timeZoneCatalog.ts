import { fixedTimeZone, fixedTimeZones } from "./fixedTimeZones";
import { getZonedParts } from "./time";

export interface FixedUtcOffsetEntry {
  hours: number;
  timeZone: string;
  label: string;
}

export interface CuratedCityEntry {
  timeZone: string;
  cityEn: string;
  cityZh: string;
  regionEn: string;
  regionZh: string;
  lon: number;
  lat: number;
  fallbackAbbr: string;
  aliases: string[];
  useCityNameForLabel?: boolean;
  legacyTimeZone?: string;
}

export interface TimeZoneCatalogItem {
  timeZone: string;
  title: string;
  subtitle: string;
  metaLine: string;
  offsetText: string;
  offsetMinutes: number;
  abbr: string | null;
  liveTime: string;
  coords: { lon: number; lat: number } | null;
  isFixedOffset: boolean;
}

export const FIXED_UTC_OFFSETS: FixedUtcOffsetEntry[] = fixedTimeZones;

const CURATED_CITIES: CuratedCityEntry[] = [
  { timeZone: "Asia/Shanghai", cityEn: "China / Shenzhen", cityZh: "中国 / 深圳", regionEn: "China", regionZh: "中国", lon: 114.06, lat: 22.54, fallbackAbbr: "CST", aliases: ["beijing", "shanghai", "shenzhen", "asia/shenzhen", "hangzhou", "guangzhou", "chengdu", "china", "cst", "北京", "上海", "深圳", "广州", "杭州", "中国"] },
  {
    timeZone: "Asia/Hong_Kong", legacyTimeZone: "Hongkong",
    cityEn: "Hong Kong, China", cityZh: "中国香港", regionEn: "Hong Kong, China", regionZh: "中国香港",
    lon: 114.17, lat: 22.32, fallbackAbbr: "HKT", useCityNameForLabel: true,
    aliases: ["hk", "hkt", "hong kong", "hong kong china", "香港"],
  },
  {
    timeZone: "Asia/Taipei", legacyTimeZone: "ROC",
    cityEn: "Taipei, China", cityZh: "中国台北", regionEn: "Taiwan, China", regionZh: "中国台湾",
    lon: 121.56, lat: 25.03, fallbackAbbr: "CST", useCityNameForLabel: true,
    aliases: ["taipei", "taipei china", "taiwan", "台北", "臺北", "台湾", "臺灣"],
  },
  { timeZone: "Asia/Tokyo", cityEn: "Tokyo", cityZh: "东京", regionEn: "Japan", regionZh: "日本", lon: 139.69, lat: 35.69, fallbackAbbr: "JST", aliases: ["tokyo", "osaka", "japan", "jst", "东京", "大阪", "日本"] },
  { timeZone: "Asia/Seoul", cityEn: "Seoul", cityZh: "首尔", regionEn: "South Korea", regionZh: "韩国", lon: 126.98, lat: 37.57, fallbackAbbr: "KST", aliases: ["seoul", "korea", "kst", "首尔", "韩国"] },
  { timeZone: "Asia/Singapore", cityEn: "Singapore", cityZh: "新加坡", regionEn: "Singapore", regionZh: "新加坡", lon: 103.82, lat: 1.35, fallbackAbbr: "SGT", aliases: ["singapore", "sg", "sgt", "新加坡"] },
  { timeZone: "Asia/Bangkok", cityEn: "Bangkok", cityZh: "曼谷", regionEn: "Thailand", regionZh: "泰国", lon: 100.5, lat: 13.76, fallbackAbbr: "ICT", aliases: ["bangkok", "thailand", "ict", "曼谷", "泰国"] },
  { timeZone: "Asia/Jakarta", cityEn: "Jakarta", cityZh: "雅加达", regionEn: "Indonesia", regionZh: "印度尼西亚", lon: 106.85, lat: -6.21, fallbackAbbr: "WIB", aliases: ["jakarta", "indonesia", "wib", "雅加达", "印尼"] },
  { timeZone: "Asia/Manila", cityEn: "Manila", cityZh: "马尼拉", regionEn: "Philippines", regionZh: "菲律宾", lon: 120.98, lat: 14.6, fallbackAbbr: "PHT", aliases: ["manila", "philippines", "pht", "马尼拉", "菲律宾"] },
  { timeZone: "Asia/Kolkata", cityEn: "Mumbai / New Delhi", cityZh: "孟买 / 新德里", regionEn: "India", regionZh: "印度", lon: 72.88, lat: 19.08, fallbackAbbr: "IST", aliases: ["india", "mumbai", "delhi", "bangalore", "bengaluru", "ist", "印度", "孟买", "新德里", "班加罗尔"] },
  { timeZone: "Asia/Kathmandu", cityEn: "Kathmandu", cityZh: "加德满都", regionEn: "Nepal", regionZh: "尼泊尔", lon: 85.32, lat: 27.72, fallbackAbbr: "NPT", aliases: ["kathmandu", "nepal", "npt", "加德满都", "尼泊尔"] },
  { timeZone: "Asia/Dubai", cityEn: "Dubai", cityZh: "迪拜", regionEn: "UAE", regionZh: "阿联酋", lon: 55.27, lat: 25.2, fallbackAbbr: "GST", aliases: ["dubai", "uae", "gst", "abu dhabi", "迪拜", "阿联酋"] },
  { timeZone: "Asia/Riyadh", cityEn: "Riyadh", cityZh: "利雅得", regionEn: "Saudi Arabia", regionZh: "沙特阿拉伯", lon: 46.68, lat: 24.71, fallbackAbbr: "AST", aliases: ["riyadh", "saudi", "ast", "利雅得", "沙特"] },
  { timeZone: "Asia/Jerusalem", cityEn: "Tel Aviv / Jerusalem", cityZh: "特拉维夫 / 耶路撒冷", regionEn: "Israel", regionZh: "以色列", lon: 34.78, lat: 32.09, fallbackAbbr: "IST", aliases: ["tel aviv", "jerusalem", "israel", "ist", "特拉维夫", "耶路撒冷", "以色列"] },
  { timeZone: "Europe/Istanbul", cityEn: "Istanbul", cityZh: "伊斯坦布尔", regionEn: "Turkey", regionZh: "土耳其", lon: 28.98, lat: 41.01, fallbackAbbr: "TRT", aliases: ["istanbul", "turkey", "trt", "伊斯坦布尔", "土耳其"] },
  { timeZone: "Europe/Moscow", cityEn: "Moscow", cityZh: "莫斯科", regionEn: "Russia", regionZh: "俄罗斯", lon: 37.62, lat: 55.76, fallbackAbbr: "MSK", aliases: ["moscow", "russia", "msk", "莫斯科", "俄罗斯"] },
  { timeZone: "Europe/London", cityEn: "London", cityZh: "伦敦", regionEn: "United Kingdom", regionZh: "英国", lon: -0.13, lat: 51.51, fallbackAbbr: "GMT", aliases: ["london", "uk", "britain", "gmt", "bst", "伦敦", "英国"] },
  { timeZone: "Europe/Dublin", cityEn: "Dublin", cityZh: "都柏林", regionEn: "Ireland", regionZh: "爱尔兰", lon: -6.26, lat: 53.35, fallbackAbbr: "GMT", aliases: ["dublin", "ireland", "ist", "都柏林", "爱尔兰"] },
  { timeZone: "Europe/Lisbon", cityEn: "Lisbon", cityZh: "里斯本", regionEn: "Portugal", regionZh: "葡萄牙", lon: -9.14, lat: 38.72, fallbackAbbr: "WET", aliases: ["lisbon", "portugal", "wet", "里斯本", "葡萄牙"] },
  { timeZone: "Europe/Paris", cityEn: "Paris", cityZh: "巴黎", regionEn: "France", regionZh: "法国", lon: 2.35, lat: 48.86, fallbackAbbr: "CET", aliases: ["paris", "france", "cet", "cest", "巴黎", "法国"] },
  { timeZone: "Europe/Berlin", cityEn: "Berlin / Munich", cityZh: "柏林 / 慕尼黑", regionEn: "Germany", regionZh: "德国", lon: 13.4, lat: 52.52, fallbackAbbr: "CET", aliases: ["berlin", "munich", "frankfurt", "germany", "cet", "cest", "柏林", "慕尼黑", "法兰克福", "德国"] },
  { timeZone: "Europe/Amsterdam", cityEn: "Amsterdam", cityZh: "阿姆斯特丹", regionEn: "Netherlands", regionZh: "荷兰", lon: 4.9, lat: 52.37, fallbackAbbr: "CET", aliases: ["amsterdam", "netherlands", "cet", "阿姆斯特丹", "荷兰"] },
  { timeZone: "Europe/Zurich", cityEn: "Zurich", cityZh: "苏黎世", regionEn: "Switzerland", regionZh: "瑞士", lon: 8.54, lat: 47.37, fallbackAbbr: "CET", aliases: ["zurich", "geneva", "switzerland", "cet", "苏黎世", "日内瓦", "瑞士"] },
  { timeZone: "Europe/Madrid", cityEn: "Madrid", cityZh: "马德里", regionEn: "Spain", regionZh: "西班牙", lon: -3.7, lat: 40.42, fallbackAbbr: "CET", aliases: ["madrid", "barcelona", "spain", "cet", "马德里", "巴塞罗那", "西班牙"] },
  { timeZone: "Europe/Rome", cityEn: "Rome / Milan", cityZh: "罗马 / 米兰", regionEn: "Italy", regionZh: "意大利", lon: 12.5, lat: 41.9, fallbackAbbr: "CET", aliases: ["rome", "milan", "italy", "cet", "罗马", "米兰", "意大利"] },
  { timeZone: "Europe/Stockholm", cityEn: "Stockholm", cityZh: "斯德哥尔摩", regionEn: "Sweden", regionZh: "瑞典", lon: 18.07, lat: 59.33, fallbackAbbr: "CET", aliases: ["stockholm", "sweden", "cet", "斯德哥尔摩", "瑞典"] },
  { timeZone: "Europe/Warsaw", cityEn: "Warsaw", cityZh: "华沙", regionEn: "Poland", regionZh: "波兰", lon: 21.01, lat: 52.23, fallbackAbbr: "CET", aliases: ["warsaw", "poland", "cet", "华沙", "波兰"] },
  { timeZone: "Europe/Athens", cityEn: "Athens", cityZh: "雅典", regionEn: "Greece", regionZh: "希腊", lon: 23.73, lat: 37.98, fallbackAbbr: "EET", aliases: ["athens", "greece", "eet", "雅典", "希腊"] },
  { timeZone: "Africa/Cairo", cityEn: "Cairo", cityZh: "开罗", regionEn: "Egypt", regionZh: "埃及", lon: 31.24, lat: 30.04, fallbackAbbr: "EET", aliases: ["cairo", "egypt", "eet", "开罗", "埃及"] },
  { timeZone: "Africa/Johannesburg", cityEn: "Johannesburg", cityZh: "约翰内斯堡", regionEn: "South Africa", regionZh: "南非", lon: 28.05, lat: -26.2, fallbackAbbr: "SAST", aliases: ["johannesburg", "cape town", "south africa", "sast", "约翰内斯堡", "开普敦", "南非"] },
  { timeZone: "America/New_York", cityEn: "New York", cityZh: "纽约", regionEn: "US Eastern", regionZh: "美国东部", lon: -74.01, lat: 40.71, fallbackAbbr: "EST", aliases: ["nyc", "new york", "boston", "miami", "est", "edt", "et", "纽约", "波士顿", "美东"] },
  { timeZone: "America/Toronto", cityEn: "Toronto", cityZh: "多伦多", regionEn: "Canada Eastern", regionZh: "加拿大东部", lon: -79.38, lat: 43.65, fallbackAbbr: "EST", aliases: ["toronto", "montreal", "ottawa", "canada", "est", "edt", "多伦多", "蒙特利尔", "加拿大"] },
  { timeZone: "America/Chicago", cityEn: "Chicago / Austin", cityZh: "芝加哥 / 奥斯汀", regionEn: "US Central", regionZh: "美国中部", lon: -87.63, lat: 41.88, fallbackAbbr: "CST", aliases: ["chicago", "austin", "dallas", "houston", "cst", "cdt", "ct", "芝加哥", "奥斯汀", "达拉斯", "美中"] },
  { timeZone: "America/Denver", cityEn: "Denver", cityZh: "丹佛", regionEn: "US Mountain", regionZh: "美国山地", lon: -104.99, lat: 39.74, fallbackAbbr: "MST", aliases: ["denver", "salt lake", "mst", "mdt", "mt", "丹佛"] },
  { timeZone: "America/Phoenix", cityEn: "Phoenix", cityZh: "菲尼克斯", regionEn: "Arizona (No DST)", regionZh: "亚利桑那（无夏令时）", lon: -112.07, lat: 33.45, fallbackAbbr: "MST", aliases: ["phoenix", "arizona", "mst", "菲尼克斯", "凤凰城"] },
  { timeZone: "America/Los_Angeles", cityEn: "San Francisco / LA", cityZh: "旧金山 / 洛杉矶", regionEn: "US Pacific", regionZh: "美国太平洋", lon: -122.42, lat: 37.77, fallbackAbbr: "PST", aliases: ["sf", "san francisco", "los angeles", "la", "seattle", "silicon valley", "pst", "pdt", "pt", "旧金山", "洛杉矶", "西雅图", "硅谷", "美西"] },
  { timeZone: "America/Vancouver", cityEn: "Vancouver", cityZh: "温哥华", regionEn: "Canada Pacific", regionZh: "加拿大太平洋", lon: -123.12, lat: 49.28, fallbackAbbr: "PST", aliases: ["vancouver", "canada", "pst", "pdt", "温哥华"] },
  { timeZone: "America/Anchorage", cityEn: "Anchorage", cityZh: "安克雷奇", regionEn: "Alaska", regionZh: "阿拉斯加", lon: -149.9, lat: 61.22, fallbackAbbr: "AKST", aliases: ["anchorage", "alaska", "akst", "安克雷奇", "阿拉斯加"] },
  { timeZone: "Pacific/Honolulu", cityEn: "Honolulu", cityZh: "火奴鲁鲁", regionEn: "Hawaii", regionZh: "夏威夷", lon: -157.86, lat: 21.31, fallbackAbbr: "HST", aliases: ["honolulu", "hawaii", "hst", "火奴鲁鲁", "夏威夷"] },
  { timeZone: "America/Mexico_City", cityEn: "Mexico City", cityZh: "墨西哥城", regionEn: "Mexico", regionZh: "墨西哥", lon: -99.13, lat: 19.43, fallbackAbbr: "CST", aliases: ["mexico", "mexico city", "cst", "墨西哥城", "墨西哥"] },
  { timeZone: "America/Sao_Paulo", cityEn: "São Paulo", cityZh: "圣保罗", regionEn: "Brazil", regionZh: "巴西", lon: -46.63, lat: -23.55, fallbackAbbr: "BRT", aliases: ["sao paulo", "rio", "brazil", "brt", "圣保罗", "巴西"] },
  { timeZone: "America/Argentina/Buenos_Aires", cityEn: "Buenos Aires", cityZh: "布宜诺斯艾利斯", regionEn: "Argentina", regionZh: "阿根廷", lon: -58.38, lat: -34.6, fallbackAbbr: "ART", aliases: ["buenos aires", "argentina", "art", "布宜诺斯艾利斯", "阿根廷"] },
  { timeZone: "Australia/Sydney", cityEn: "Sydney / Melbourne", cityZh: "悉尼 / 墨尔本", regionEn: "Australia", regionZh: "澳大利亚", lon: 151.21, lat: -33.87, fallbackAbbr: "AEST", aliases: ["sydney", "melbourne", "australia", "aest", "aedt", "悉尼", "墨尔本", "澳大利亚"] },
  { timeZone: "Australia/Perth", cityEn: "Perth", cityZh: "珀斯", regionEn: "Western Australia", regionZh: "西澳大利亚", lon: 115.86, lat: -31.95, fallbackAbbr: "AWST", aliases: ["perth", "awst", "珀斯"] },
  { timeZone: "Pacific/Auckland", cityEn: "Auckland", cityZh: "奥克兰", regionEn: "New Zealand", regionZh: "新西兰", lon: 174.76, lat: -36.85, fallbackAbbr: "NZST", aliases: ["auckland", "wellington", "new zealand", "nzst", "nzdt", "奥克兰", "新西兰"] },
  { timeZone: "UTC", cityEn: "UTC", cityZh: "协调世界时 (UTC)", regionEn: "Universal Time", regionZh: "标准参考时间", lon: 0, lat: 51.48, fallbackAbbr: "UTC", aliases: ["utc", "gmt", "zulu", "协调世界时", "格林威治"] },
];

const curatedByZone = new Map<string, CuratedCityEntry>(
  CURATED_CITIES.map((entry) => [entry.timeZone.toLowerCase(), entry]),
);
for (const entry of CURATED_CITIES) {
  if (entry.legacyTimeZone) curatedByZone.set(entry.legacyTimeZone.toLowerCase(), entry);
}

function getCuratedCity(timeZone: string) {
  return curatedByZone.get(timeZone.toLowerCase());
}

let cachedAllZones: string[] | null = null;

function getAllSupportedZones(): string[] {
  if (cachedAllZones) return cachedAllZones;
  const curatedZones = CURATED_CITIES.map((entry) => entry.timeZone);
  let intlZones: string[] = [];
  try {
    intlZones = Intl.supportedValuesOf("timeZone");
  } catch {
    intlZones = [];
  }
  cachedAllZones = Array.from(new Set([...curatedZones, "UTC", ...intlZones]));
  return cachedAllZones;
}

export function findFixedOffsetEntry(timeZone: string): FixedUtcOffsetEntry | undefined {
  return fixedTimeZone(timeZone);
}

export function getTimeZoneOffsetMinutes(timeZone: string, utcMs: number): number {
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

export function formatUtcOffsetLabel(offsetMinutes: number): string {
  if (offsetMinutes === 0) return "UTC+0";
  const sign = offsetMinutes > 0 ? "+" : "−";
  const abs = Math.abs(offsetMinutes);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  return mins === 0
    ? `UTC${sign}${hours}`
    : `UTC${sign}${hours}:${String(mins).padStart(2, "0")}`;
}

export function getTimeZoneCode(timeZone: string, utcMs: number): string | null {
  if (timeZone === "UTC") return "UTC";
  if (fixedTimeZone(timeZone)) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(new Date(utcMs));
    const value = parts.find((part) => part.type === "timeZoneName")?.value ?? "";
    if (value && !/^(GMT|UTC)[+-]/i.test(value)) {
      return value;
    }
  } catch {
    // Fall back to curated abbreviation below.
  }
  return getCuratedCity(timeZone)?.fallbackAbbr ?? null;
}

export function formatTimeZoneMetaLine(timeZone: string, utcMs: number): string {
  const offsetText = formatUtcOffsetLabel(getTimeZoneOffsetMinutes(timeZone, utcMs));
  if (timeZone === "UTC") return `${offsetText} · UTC`;
  const code = getTimeZoneCode(timeZone, utcMs);
  return code
    ? `${offsetText} · ${code} · ${timeZone}`
    : `${offsetText} · ${timeZone}`;
}

export function getCityCoordinates(timeZone: string): { lon: number; lat: number } | null {
  const curated = getCuratedCity(timeZone);
  return curated ? { lon: curated.lon, lat: curated.lat } : null;
}

export function timeZoneLabel(timeZone: string, locale: string): string {
  const city = getCuratedCity(timeZone);
  if (city?.useCityNameForLabel) return locale.startsWith("zh") ? city.cityZh : city.cityEn;
  return fixedTimeZone(timeZone)?.label ?? timeZone.replaceAll("_", " ");
}

export function getLaneDefaultTitle(timeZone: string, locale: string): string {
  const fixed = findFixedOffsetEntry(timeZone);
  if (fixed && timeZone !== "UTC") return fixed.label;
  const curated = getCuratedCity(timeZone);
  const isZh = locale.startsWith("zh");
  if (curated) return isZh ? curated.cityZh : curated.cityEn;
  const segments = timeZone.split("/");
  return (segments[segments.length - 1] ?? timeZone).replaceAll("_", " ");
}

export function getLaneSubtitle(timeZone: string, locale: string): string {
  const fixed = findFixedOffsetEntry(timeZone);
  if (fixed && timeZone !== "UTC") {
    return locale.startsWith("zh") ? "固定时差" : "Fixed offset";
  }
  const curated = getCuratedCity(timeZone);
  const isZh = locale.startsWith("zh");
  if (curated) return isZh ? curated.regionZh : curated.regionEn;
  const segments = timeZone.split("/");
  return segments.length > 1 ? segments.slice(0, -1).join(" / ").replaceAll("_", " ") : timeZone;
}

function formatCatalogClock(hour: number, minute: number, hourFormat: "24h" | "12h"): string {
  const h24 = ((hour % 24) + 24) % 24;
  const mm = String(minute).padStart(2, "0");
  if (hourFormat === "24h") {
    return `${String(h24).padStart(2, "0")}:${mm}`;
  }
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mm} ${period}`;
}

export function searchTimeZoneCatalog(
  query: string,
  locale: string,
  nowMs: number,
  options: {
    hourFormat?: "24h" | "12h";
    offsetHourFilter?: number | null;
    limit?: number;
    priorityZones?: string[];
  } = {},
): TimeZoneCatalogItem[] {
  const {
    hourFormat = "24h",
    offsetHourFilter = null,
    limit = 80,
    priorityZones = [],
  } = options;
  const normalizedQuery = query.trim().replace(/[_/]/g, " ").toLowerCase();
  const allZones = Array.from(new Set([...priorityZones, ...getAllSupportedZones()]));
  const results: Array<{ score: number; item: TimeZoneCatalogItem }> = [];

  for (const timeZone of allZones) {
    const fixed = findFixedOffsetEntry(timeZone);
    if (
      timeZone.startsWith("Etc/") &&
      !normalizedQuery.includes("etc") &&
      !normalizedQuery.includes("utc") &&
      !normalizedQuery.includes("gmt")
    ) {
      continue;
    }

    const offsetMinutes = getTimeZoneOffsetMinutes(timeZone, nowMs);
    if (offsetHourFilter !== null) {
      const bandHour = Math.round(offsetMinutes / 60);
      if (bandHour !== offsetHourFilter) continue;
    }

    const curated = getCuratedCity(timeZone);
    const title = getLaneDefaultTitle(timeZone, locale);
    const subtitle = getLaneSubtitle(timeZone, locale);
    const offsetText = formatUtcOffsetLabel(offsetMinutes);
    const abbr = getTimeZoneCode(timeZone, nowMs);
    const metaLine = formatTimeZoneMetaLine(timeZone, nowMs);

    const searchFields = [
      timeZone,
      timeZone.replace(/[_/]/g, " "),
      title,
      subtitle,
      metaLine,
      offsetText,
      offsetText.replace("−", "-"),
      abbr ?? "",
      ...(curated
        ? [curated.cityEn, curated.cityZh, curated.regionEn, curated.regionZh, ...curated.aliases]
        : []),
      ...(fixed ? [fixed.label, fixed.label.replace("−", "-")] : []),
    ]
      .join(" ")
      .replace(/[_/]/g, " ")
      .toLowerCase();

    if (normalizedQuery && !searchFields.includes(normalizedQuery)) {
      continue;
    }

    let score = curated ? 100 : 10;
    if (priorityZones.includes(timeZone)) score += 25;
    if (normalizedQuery) {
      const titleLower = title.toLowerCase();
      if (titleLower === normalizedQuery || abbr?.toLowerCase() === normalizedQuery) {
        score += 200;
      } else if (titleLower.startsWith(normalizedQuery)) {
        score += 120;
      } else if (curated?.aliases.some((alias) => alias.toLowerCase() === normalizedQuery)) {
        score += 150;
      } else if (curated?.aliases.some((alias) => alias.toLowerCase().startsWith(normalizedQuery))) {
        score += 80;
      }
    } else if (!curated && offsetHourFilter === null && !priorityZones.includes(timeZone)) {
      continue;
    }

    const parts = getZonedParts(nowMs, timeZone);
    const liveTime = formatCatalogClock(parts.hour, parts.minute, hourFormat);

    results.push({
      score,
      item: {
        timeZone,
        title,
        subtitle,
        metaLine,
        offsetText,
        offsetMinutes,
        abbr,
        liveTime,
        coords: getCityCoordinates(timeZone),
        isFixedOffset: Boolean(fixed && timeZone !== "UTC"),
      },
    });
  }

  results.sort((a, b) => {
    if (normalizedQuery && b.score !== a.score) return b.score - a.score;
    if (a.item.offsetMinutes !== b.item.offsetMinutes) {
      return a.item.offsetMinutes - b.item.offsetMinutes;
    }
    return a.item.title.localeCompare(b.item.title, locale);
  });

  return results.slice(0, limit).map((entry) => entry.item);
}
