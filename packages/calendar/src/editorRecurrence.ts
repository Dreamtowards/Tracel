import { parseRRule } from "./recurrence";
import { addDaysToDateKey, formatDateKey, getZonedParts, parseDateKey, zonedPartsToUtcMs } from "./time";

export type RepeatPreset = "none" | "daily" | "weekly" | "weekdays" | "monthly" | "yearly" | "custom";

const presetRules = {
  daily: "FREQ=DAILY",
  weekly: "FREQ=WEEKLY",
  weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  monthly: "FREQ=MONTHLY",
  yearly: "FREQ=YEARLY",
};

export function detectRepeatPreset(rrule: string | null): RepeatPreset {
  if (!rrule) return "none";
  const parsed = parseRRule(rrule);
  if (!parsed) return "custom";
  // Only offer a simple preset when its controls represent the whole rule.
  const keys = rrule.replace(/^RRULE:/i, "").split(";").map((part) => part.split("=")[0].toUpperCase());
  if (keys.some((key) => !["FREQ", "INTERVAL", "UNTIL", "BYDAY", "WKST"].includes(key))) return "custom";
  if (parsed.interval !== 1) return "custom";
  if (parsed.freq === "DAILY" && !parsed.byDay) return "daily";
  if (parsed.freq === "WEEKLY") {
    if (parsed.byDay?.length === 5 && new Set(parsed.byDay.map((d) => d.day)).size === 5 &&
      parsed.byDay.every((d) => d.nth == null && d.day >= 1 && d.day <= 5)) return "weekdays";
    if (!parsed.byDay || (parsed.byDay.length === 1 && parsed.byDay[0].nth == null)) return "weekly";
  }
  if (parsed.freq === "MONTHLY" && !parsed.byDay) return "monthly";
  if (parsed.freq === "YEARLY" && !parsed.byDay) return "yearly";
  return "custom";
}

export function repeatUntilDate(rrule: string | null, timezone: string): string {
  if (!rrule) return "";
  const parsed = parseRRule(rrule);
  if (!parsed?.untilDate) return "";
  if (/(?:^|;)UNTIL=\d{8}(?:;|$)/i.test(rrule.replace(/^RRULE:/i, ""))) return parsed.untilDate;
  const p = getZonedParts(parsed.untilMs!, timezone);
  return formatDateKey(p.year, p.month, p.day);
}

export function buildRRuleFromPreset(
  preset: RepeatPreset,
  untilDate: string,
  originalRRule: string | null,
  timezone: string,
  isAllDay: boolean,
): string | null {
  if (preset === "none") return null;
  if (preset === "custom") return originalRRule;
  const samePreset = preset === detectRepeatPreset(originalRRule);
  if (samePreset && untilDate === repeatUntilDate(originalRRule, timezone)) return originalRRule;

  const base = samePreset && originalRRule
    ? originalRRule.replace(/^RRULE:/i, "").split(";").filter((part) => !/^UNTIL=/i.test(part)).join(";")
    : presetRules[preset];
  if (!untilDate) return base;
  if (isAllDay) return `${base};UNTIL=${untilDate.replaceAll("-", "")}`;
  const nextDay = parseDateKey(addDaysToDateKey(untilDate, 1));
  const endMs = zonedPartsToUtcMs({ ...nextDay, hour: 0, minute: 0, second: 0 }, timezone) - 1000;
  const until = new Date(endMs).toISOString().replace(/[-:]/g, "").replace(".000", "");
  return `${base};UNTIL=${until}`;
}
