import { clampRange, type Range } from "@tracel/timeline/model";
import { getLocalTimeZone, localDayEndMs, localDayStartMs, utcMsToDateKey } from "@tracel/timeline/time-zone";
import type { QuotaAccount } from "./model";

export function quotaResetCreditDescription(account: QuotaAccount, formatDate: (at: number) => string): string {
  const lines = [`当前可用 Reset ${account.resetsRemaining} 次`];
  if (!account.resetsRemaining) return lines[0];
  const known = account.resetExpiriesMs ?? (account.resetExpiresAtMs === undefined ? [] : [account.resetExpiresAtMs]);
  if (account.resetExpiresAtMs !== undefined) {
    lines.push(`到期时间：${known.map(formatDate).join("、")}`);
  } else {
    lines.push("本次采集未返回完整到期明细");
    if (known.length) lines.push(`本次已返回的到期时间：${known.map(formatDate).join("、")}`);
    const previous = account.lastKnownResetCredits;
    if (previous) lines.push(`上次完整记录（采集于 ${formatDate(previous.at)}，${previous.count} 张，仅供参考）：${previous.expiriesMs.map(formatDate).join("、")}`);
  }
  return lines.join("\n");
}

export function quotaSampleAge(at: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return `${seconds}秒前`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}分钟前`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}小时前`;
  return `${Math.floor(seconds / 86_400)}天前`;
}

export function quotaAccountNotice(account: QuotaAccount, samplePeriodSeconds: number, now: number) {
  const at = account.lastSuccessfulAtMs;
  if (at === undefined) return null;
  const failed = account.lastFailedAtMs !== undefined && account.lastFailedAtMs >= at;
  if (!failed && now - at < 2 * samplePeriodSeconds * 1_000) return null;
  return { at, failed, label: quotaSampleAge(at, now) };
}

export const quotaDateKey = utcMsToDateKey;

/** Calendar days use local midnight, including short/long daylight-saving days. */
export function quotaDayRange(value: string, epoch: string, bounds: Range, timeZone = getLocalTimeZone()): Range {
  const start = localDayStartMs(value, timeZone), end = localDayEndMs(value, timeZone);
  const origin = Date.parse(epoch);
  return clampRange({ start: Math.max(bounds.start, (start - origin) / 1000), end: Math.min(bounds.end, (end - origin) / 1000) }, bounds);
}

export function quotaDuration(seconds: number) {
  if (seconds < 60) return "不足1分钟";
  const minutes = Math.round(seconds / 60), days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), rest = minutes % 60;
  return [days ? `${days}天` : "", hours ? `${hours}小时` : "", rest ? `${rest}分` : ""].filter(Boolean).join(" ");
}

export function quotaRangeLabel(epoch: string, range: Range, timeZone = getLocalTimeZone()) {
  const origin = Date.parse(epoch), startMs = origin + range.start * 1000, endMs = origin + range.end * 1000;
  const start = new Date(startMs), end = new Date(endMs);
  const startDay = quotaDateKey(startMs, timeZone), endDay = quotaDateKey(endMs, timeZone);
  const sameDay = startDay === quotaDateKey(endMs - 1, timeZone);
  const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone, ...(startDay.slice(0, 4) !== endDay.slice(0, 4) ? { year: "numeric" } : {}) };
  const date = (value: Date) => value.toLocaleDateString("zh-CN", options);
  const clock = (value: Date) => value.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
  const endClock = sameDay && endDay !== startDay ? "24:00" : clock(end);
  return `${date(start)} ${clock(start)} — ${sameDay ? "" : `${date(end)} `}${endClock}`;
}
