import { getZonedParts } from "@tracel/calendar/time";
import {
  formatTimeClock,
  formatUtcOffset,
  getOffsetMinutes,
  getTimeZoneAbbr,
  type HourFormat,
} from "./model";

export interface CuratedCityEntry {
  timeZone: string;
  cityEn: string;
  cityZh: string;
  regionEn: string;
  regionZh: string;
  aliases: string[];
}

export interface FixedUtcOffsetEntry {
  hours: number;
  timeZone: string;
  label: string;
}

export interface TimeZoneSearchItem {
  timeZone: string;
  title: string;
  subtitle: string;
  offsetText: string;
  offsetMinutes: number;
  abbr: string;
  liveTime: string;
  isFixedOffset: boolean;
}

export const FIXED_UTC_OFFSETS: FixedUtcOffsetEntry[] = Array.from(
  { length: 27 },
  (_, index) => {
    const hours = index - 12;
    return {
      hours,
      // IANA Etc/GMT identifiers use the inverted sign convention.
      timeZone:
        hours === 0 ? "UTC" : `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`,
      label: hours === 0 ? "UTC+0" : `UTC${hours > 0 ? "+" : "−"}${Math.abs(hours)}`,
    };
  },
);

const CURATED_CITIES: CuratedCityEntry[] = [
  { timeZone: "Asia/Shanghai", cityEn: "Beijing / Shanghai", cityZh: "北京 / 上海", regionEn: "China", regionZh: "中国", aliases: ["beijing", "shanghai", "shenzhen", "hangzhou", "guangzhou", "chengdu", "china", "cst", "北京", "上海", "深圳", "广州", "杭州", "中国"] },
  { timeZone: "Asia/Hong_Kong", cityEn: "Hong Kong", cityZh: "香港", regionEn: "China", regionZh: "中国香港", aliases: ["hk", "hkt", "hong kong", "香港"] },
  { timeZone: "Asia/Taipei", cityEn: "Taipei", cityZh: "台北", regionEn: "Taiwan", regionZh: "中国台湾", aliases: ["taipei", "taiwan", "台北", "台湾"] },
  { timeZone: "Asia/Tokyo", cityEn: "Tokyo", cityZh: "东京", regionEn: "Japan", regionZh: "日本", aliases: ["tokyo", "osaka", "japan", "jst", "东京", "大阪", "日本"] },
  { timeZone: "Asia/Seoul", cityEn: "Seoul", cityZh: "首尔", regionEn: "South Korea", regionZh: "韩国", aliases: ["seoul", "korea", "kst", "首尔", "韩国"] },
  { timeZone: "Asia/Singapore", cityEn: "Singapore", cityZh: "新加坡", regionEn: "Singapore", regionZh: "新加坡", aliases: ["singapore", "sg", "sgt", "新加坡"] },
  { timeZone: "Asia/Bangkok", cityEn: "Bangkok", cityZh: "曼谷", regionEn: "Thailand", regionZh: "泰国", aliases: ["bangkok", "thailand", "ict", "曼谷", "泰国"] },
  { timeZone: "Asia/Jakarta", cityEn: "Jakarta", cityZh: "雅加达", regionEn: "Indonesia", regionZh: "印度尼西亚", aliases: ["jakarta", "indonesia", "wib", "雅加达", "印尼"] },
  { timeZone: "Asia/Manila", cityEn: "Manila", cityZh: "马尼拉", regionEn: "Philippines", regionZh: "菲律宾", aliases: ["manila", "philippines", "pht", "马尼拉", "菲律宾"] },
  { timeZone: "Asia/Kolkata", cityEn: "Mumbai / New Delhi", cityZh: "孟买 / 新德里", regionEn: "India", regionZh: "印度", aliases: ["india", "mumbai", "delhi", "bangalore", "bengaluru", "ist", "印度", "孟买", "新德里", "班加罗尔"] },
  { timeZone: "Asia/Kathmandu", cityEn: "Kathmandu", cityZh: "加德满都", regionEn: "Nepal", regionZh: "尼泊尔", aliases: ["kathmandu", "nepal", "npt", "加德满都", "尼泊尔"] },
  { timeZone: "Asia/Dubai", cityEn: "Dubai", cityZh: "迪拜", regionEn: "UAE", regionZh: "阿联酋", aliases: ["dubai", "uae", "gst", "abu dhabi", "迪拜", "阿联酋"] },
  { timeZone: "Asia/Riyadh", cityEn: "Riyadh", cityZh: "利雅得", regionEn: "Saudi Arabia", regionZh: "沙特阿拉伯", aliases: ["riyadh", "saudi", "ast", "利雅得", "沙特"] },
  { timeZone: "Asia/Jerusalem", cityEn: "Tel Aviv / Jerusalem", cityZh: "特拉维夫 / 耶路撒冷", regionEn: "Israel", regionZh: "以色列", aliases: ["tel aviv", "jerusalem", "israel", "ist", "特拉维夫", "耶路撒冷", "以色列"] },
  { timeZone: "Europe/Istanbul", cityEn: "Istanbul", cityZh: "伊斯坦布尔", regionEn: "Turkey", regionZh: "土耳其", aliases: ["istanbul", "turkey", "trt", "伊斯坦布尔", "土耳其"] },
  { timeZone: "Europe/Moscow", cityEn: "Moscow", cityZh: "莫斯科", regionEn: "Russia", regionZh: "俄罗斯", aliases: ["moscow", "russia", "msk", "莫斯科", "俄罗斯"] },
  { timeZone: "Europe/London", cityEn: "London", cityZh: "伦敦", regionEn: "United Kingdom", regionZh: "英国", aliases: ["london", "uk", "britain", "gmt", "bst", "伦敦", "英国"] },
  { timeZone: "Europe/Dublin", cityEn: "Dublin", cityZh: "都柏林", regionEn: "Ireland", regionZh: "爱尔兰", aliases: ["dublin", "ireland", "ist", "都柏林", "爱尔兰"] },
  { timeZone: "Europe/Lisbon", cityEn: "Lisbon", cityZh: "里斯本", regionEn: "Portugal", regionZh: "葡萄牙", aliases: ["lisbon", "portugal", "wet", "里斯本", "葡萄牙"] },
  { timeZone: "Europe/Paris", cityEn: "Paris", cityZh: "巴黎", regionEn: "France", regionZh: "法国", aliases: ["paris", "france", "cet", "cest", "巴黎", "法国"] },
  { timeZone: "Europe/Berlin", cityEn: "Berlin / Munich", cityZh: "柏林 / 慕尼黑", regionEn: "Germany", regionZh: "德国", aliases: ["berlin", "munich", "frankfurt", "germany", "cet", "cest", "柏林", "慕尼黑", "法兰克福", "德国"] },
  { timeZone: "Europe/Amsterdam", cityEn: "Amsterdam", cityZh: "阿姆斯特丹", regionEn: "Netherlands", regionZh: "荷兰", aliases: ["amsterdam", "netherlands", "cet", "阿姆斯特丹", "荷兰"] },
  { timeZone: "Europe/Zurich", cityEn: "Zurich", cityZh: "苏黎世", regionEn: "Switzerland", regionZh: "瑞士", aliases: ["zurich", "geneva", "switzerland", "cet", "苏黎世", "日内瓦", "瑞士"] },
  { timeZone: "Europe/Madrid", cityEn: "Madrid", cityZh: "马德里", regionEn: "Spain", regionZh: "西班牙", aliases: ["madrid", "barcelona", "spain", "cet", "马德里", "巴塞罗那", "西班牙"] },
  { timeZone: "Europe/Rome", cityEn: "Rome / Milan", cityZh: "罗马 / 米兰", regionEn: "Italy", regionZh: "意大利", aliases: ["rome", "milan", "italy", "cet", "罗马", "米兰", "意大利"] },
  { timeZone: "Europe/Stockholm", cityEn: "Stockholm", cityZh: "斯德哥尔摩", regionEn: "Sweden", regionZh: "瑞典", aliases: ["stockholm", "sweden", "cet", "斯德哥尔摩", "瑞典"] },
  { timeZone: "Europe/Warsaw", cityEn: "Warsaw", cityZh: "华沙", regionEn: "Poland", regionZh: "波兰", aliases: ["warsaw", "poland", "cet", "华沙", "波兰"] },
  { timeZone: "Europe/Athens", cityEn: "Athens", cityZh: "雅典", regionEn: "Greece", regionZh: "希腊", aliases: ["athens", "greece", "eet", "雅典", "希腊"] },
  { timeZone: "Africa/Cairo", cityEn: "Cairo", cityZh: "开罗", regionEn: "Egypt", regionZh: "埃及", aliases: ["cairo", "egypt", "eet", "开罗", "埃及"] },
  { timeZone: "Africa/Johannesburg", cityEn: "Johannesburg", cityZh: "约翰内斯堡", regionEn: "South Africa", regionZh: "南非", aliases: ["johannesburg", "cape town", "south africa", "sast", "约翰内斯堡", "开普敦", "南非"] },
  { timeZone: "America/New_York", cityEn: "New York", cityZh: "纽约", regionEn: "US Eastern", regionZh: "美国东部", aliases: ["nyc", "new york", "boston", "miami", "est", "edt", "et", "纽约", "波士顿", "美东"] },
  { timeZone: "America/Toronto", cityEn: "Toronto", cityZh: "多伦多", regionEn: "Canada Eastern", regionZh: "加拿大东部", aliases: ["toronto", "montreal", "ottawa", "canada", "est", "edt", "多伦多", "蒙特利尔", "加拿大"] },
  { timeZone: "America/Chicago", cityEn: "Chicago / Austin", cityZh: "芝加哥 / 奥斯汀", regionEn: "US Central", regionZh: "美国中部", aliases: ["chicago", "austin", "dallas", "houston", "cst", "cdt", "ct", "芝加哥", "奥斯汀", "达拉斯", "美中"] },
  { timeZone: "America/Denver", cityEn: "Denver", cityZh: "丹佛", regionEn: "US Mountain", regionZh: "美国山地", aliases: ["denver", "salt lake", "mst", "mdt", "mt", "丹佛"] },
  { timeZone: "America/Phoenix", cityEn: "Phoenix", cityZh: "菲尼克斯", regionEn: "Arizona (No DST)", regionZh: "亚利桑那（无夏令时）", aliases: ["phoenix", "arizona", "mst", "菲尼克斯", "凤凰城"] },
  { timeZone: "America/Los_Angeles", cityEn: "San Francisco / LA", cityZh: "旧金山 / 洛杉矶", regionEn: "US Pacific", regionZh: "美国太平洋", aliases: ["sf", "san francisco", "los angeles", "la", "seattle", "silicon valley", "pst", "pdt", "pt", "旧金山", "洛杉矶", "西雅图", "硅谷", "美西"] },
  { timeZone: "America/Vancouver", cityEn: "Vancouver", cityZh: "温哥华", regionEn: "Canada Pacific", regionZh: "加拿大太平洋", aliases: ["vancouver", "canada", "pst", "pdt", "温哥华"] },
  { timeZone: "America/Anchorage", cityEn: "Anchorage", cityZh: "安克雷奇", regionEn: "Alaska", regionZh: "阿拉斯加", aliases: ["anchorage", "alaska", "akst", "安克雷奇", "阿拉斯加"] },
  { timeZone: "Pacific/Honolulu", cityEn: "Honolulu", cityZh: "火奴鲁鲁", regionEn: "Hawaii", regionZh: "夏威夷", aliases: ["honolulu", "hawaii", "hst", "火奴鲁鲁", "夏威夷"] },
  { timeZone: "America/Mexico_City", cityEn: "Mexico City", cityZh: "墨西哥城", regionEn: "Mexico", regionZh: "墨西哥", aliases: ["mexico", "mexico city", "cst", "墨西哥城", "墨西哥"] },
  { timeZone: "America/Sao_Paulo", cityEn: "São Paulo", cityZh: "圣保罗", regionEn: "Brazil", regionZh: "巴西", aliases: ["sao paulo", "rio", "brazil", "brt", "圣保罗", "巴西"] },
  { timeZone: "America/Argentina/Buenos_Aires", cityEn: "Buenos Aires", cityZh: "布宜诺斯艾利斯", regionEn: "Argentina", regionZh: "阿根廷", aliases: ["buenos aires", "argentina", "art", "布宜诺斯艾利斯", "阿根廷"] },
  { timeZone: "Australia/Sydney", cityEn: "Sydney / Melbourne", cityZh: "悉尼 / 墨尔本", regionEn: "Australia", regionZh: "澳大利亚", aliases: ["sydney", "melbourne", "australia", "aest", "aedt", "悉尼", "墨尔本", "澳大利亚"] },
  { timeZone: "Australia/Perth", cityEn: "Perth", cityZh: "珀斯", regionEn: "Western Australia", regionZh: "西澳大利亚", aliases: ["perth", "awst", "珀斯"] },
  { timeZone: "Pacific/Auckland", cityEn: "Auckland", cityZh: "奥克兰", regionEn: "New Zealand", regionZh: "新西兰", aliases: ["auckland", "wellington", "new zealand", "nzst", "nzdt", "奥克兰", "新西兰"] },
  { timeZone: "UTC", cityEn: "UTC", cityZh: "协调世界时 (UTC)", regionEn: "Universal Time", regionZh: "标准参考时间", aliases: ["utc", "gmt", "zulu", "协调世界时", "格林威治"] },
];

const curatedByZone = new Map<string, CuratedCityEntry>(
  CURATED_CITIES.map((entry) => [entry.timeZone, entry]),
);

const fixedByZone = new Map<string, FixedUtcOffsetEntry>(
  FIXED_UTC_OFFSETS.map((entry) => [entry.timeZone, entry]),
);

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
  return fixedByZone.get(timeZone);
}

export function getLaneDefaultTitle(timeZone: string, locale: string): string {
  const fixed = findFixedOffsetEntry(timeZone);
  if (fixed && timeZone !== "UTC") return fixed.label;
  const curated = curatedByZone.get(timeZone);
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
  const curated = curatedByZone.get(timeZone);
  const isZh = locale.startsWith("zh");
  if (curated) return isZh ? curated.regionZh : curated.regionEn;
  const segments = timeZone.split("/");
  return segments.length > 1 ? segments.slice(0, -1).join(" / ").replaceAll("_", " ") : timeZone;
}

export function searchTimeZoneCatalog(
  query: string,
  locale: string,
  nowMs: number,
  hourFormat: HourFormat = "24h",
  limit = 60,
): TimeZoneSearchItem[] {
  const normalizedQuery = query.trim().replace(/[_/]/g, " ").toLowerCase();
  const isZh = locale.startsWith("zh");
  const allZones = getAllSupportedZones();
  const results: Array<{ score: number; item: TimeZoneSearchItem }> = [];

  for (const timeZone of allZones) {
    // Skip raw Etc/ zones from general city search unless explicitly searched or UTC.
    const fixed = findFixedOffsetEntry(timeZone);
    if (timeZone.startsWith("Etc/") && !normalizedQuery.includes("etc") && !normalizedQuery.includes("utc") && !normalizedQuery.includes("gmt")) {
      continue;
    }

    const curated = curatedByZone.get(timeZone);
    const title = getLaneDefaultTitle(timeZone, locale);
    const subtitle = getLaneSubtitle(timeZone, locale);
    const offsetMinutes = getOffsetMinutes(timeZone, nowMs);
    const offsetText = formatUtcOffset(offsetMinutes);
    const abbr = getTimeZoneAbbr(timeZone, nowMs);

    const searchFields = [
      timeZone.replace(/[_/]/g, " "),
      title,
      subtitle,
      offsetText,
      offsetText.replace("−", "-"),
      abbr,
      ...(curated ? [curated.cityEn, curated.cityZh, curated.regionEn, curated.regionZh, ...curated.aliases] : []),
      ...(fixed ? [fixed.label, fixed.label.replace("−", "-")] : []),
    ]
      .join(" ")
      .toLowerCase();

    if (normalizedQuery && !searchFields.includes(normalizedQuery)) {
      continue;
    }

    let score = curated ? 100 : 10;
    if (normalizedQuery) {
      const titleLower = title.toLowerCase();
      if (titleLower === normalizedQuery || abbr.toLowerCase() === normalizedQuery) {
        score += 200;
      } else if (titleLower.startsWith(normalizedQuery)) {
        score += 120;
      } else if (curated?.aliases.some((alias) => alias.toLowerCase() === normalizedQuery)) {
        score += 150;
      } else if (curated?.aliases.some((alias) => alias.toLowerCase().startsWith(normalizedQuery))) {
        score += 80;
      }
    } else if (!curated) {
      // Without a search query, only show the curated cities + UTC so the default list stays crisp.
      continue;
    }

    const parts = getZonedParts(nowMs, timeZone);
    const liveTime = formatTimeClock(parts.hour, parts.minute, hourFormat);

    results.push({
      score,
      item: {
        timeZone,
        title: isZh && curated ? curated.cityZh : title,
        subtitle,
        offsetText,
        offsetMinutes,
        abbr,
        liveTime,
        isFixedOffset: Boolean(fixed && timeZone !== "UTC"),
      },
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.item.title.localeCompare(b.item.title, locale);
  });

  return results.slice(0, limit).map((entry) => entry.item);
}
