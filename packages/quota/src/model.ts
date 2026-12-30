import { metricAt, type Capture, type MetricKey } from "@tracel/timeline/model";

export type QuotaAccount = {
  id: string; name: string; provider: string; plan: string;
  identity?: string;
  status: "enabled" | "draining" | "disabled";
  lastSuccessfulAtMs?: number;
  lastFailedAtMs?: number;
  resetsRemaining?: number;
  /** Earliest expiry among currently available Reset credits, in UTC milliseconds. */
  resetExpiresAtMs?: number;
  /** Individually reported expirations; unknown dates are omitted, never inferred. */
  resetExpiriesMs?: number[];
  /** Last complete dated inventory; reference only when the latest read omits details. */
  lastKnownResetCredits?: { at: number; count: number; expiriesMs: number[] };
};
export type QuotaCadence = "fiveHours" | "daily" | "weekly" | "monthly" | "thirtyDays";
export type QuotaBalance = { unit: "credits"; remaining: number; limit: number };
export type QuotaTrack = {
  id: string; accountId: string; name: string; unit: "%" | "CNY" | "credits" | (string & {});
  max: number; color: string; capacity?: number; capacityUnit?: string; cycleMs?: number;
  periodLabel?: string;
  quotaGroup?: string;
  lastReading?: { at: number; remaining: number; balance?: QuotaBalance };
  lastKnownReset?: { at: number; sampledAt: number };
};
export type QuotaSample = {
  at: number;
  endAt?: number;
  values: Record<string, number | null>;
  breakInterpolation?: string[];
  resetAtByTrack?: Record<string, number>;
};
export type QuotaFailure = {
  id: string; accountId: string; at: number;
  errorCode?: string; error?: string;
};
export type QuotaDataset = {
  mode: "demo" | "connected"; label: string;
  historyStartMs?: number;
  latestSuccessMs?: number;
  startMs: number; endMs: number; samplePeriodSeconds: number;
  accounts: QuotaAccount[]; tracks: QuotaTrack[];
  /** UTC milliseconds. Each sample stores readings, never repeated account metadata. */
  samples: QuotaSample[];
  resets: { id: string; trackId: string; at: number; kind: "confirmed" | "projected" }[];
  failures?: QuotaFailure[];
};
export interface QuotaDataSource { load(): Promise<QuotaDataset> }
export const quotaKey = (id: string): MetricKey => `metric:${id}`;
export const accountStatus = { enabled: "启用", draining: "排空", disabled: "禁用" };
export function quotaProviderName(provider: string) {
  switch (provider.toLowerCase()) {
    case "codex": return "Codex";
    case "cursor": return "Cursor";
    case "antigravity": return "Antigravity";
    case "opencode-go": return "OpenCode Go";
    case "qoder": return "Qoder";
    default: return provider;
  }
}
const quotaPlanLabels = new Map([
  ["plus", "Plus"], ["pro", "Pro"], ["free", "Free"], ["team", "Team"], ["teams", "Teams"],
  ["business", "Business"], ["enterprise", "Enterprise"], ["edu", "Edu"], ["ultra", "Ultra"],
  ["hobby", "Hobby"], ["pro_plus", "Pro+"],
]);
export const quotaPlanName = (plan: string) => quotaPlanLabels.get(plan.trim().toLowerCase()) ?? plan.trim();
export const quotaAccountName = (account: QuotaAccount) => [account.name, quotaPlanName(account.plan)].filter(Boolean).join(" ");
type TrackTitle = Pick<QuotaTrack, "name" | "periodLabel">;
export function quotaTrackTitle({ name, periodLabel }: TrackTitle): { name: string; badge?: string } {
  const period = periodLabel?.trim();
  if (!period) return { name };
  const pattern = period.split(/\s+/)
    .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s*");
  const embeddedPeriod = new RegExp(`${/^\d/.test(period) ? "(?<!\\d)" : ""}${pattern}`, "g");
  const withoutPeriod = name.replace(embeddedPeriod, "");
  if (withoutPeriod === name) return { name, badge: period };
  const title = withoutPeriod
    .replace(/[(（]\s*[)）]/g, "")
    .replace(/(?:\s*[·|/]\s*){2,}/g, " · ")
    .replace(/^[\s·|/:：–—-]+|[\s·|/:：–—-]+$/g, "")
    .replace(/\s{2,}/g, " ");
  return title ? { name: title, badge: period } : { name: period };
}
export function quotaTrackName(track: TrackTitle) {
  const { name, badge } = quotaTrackTitle(track);
  return badge ? `${name} · ${badge}` : name;
}
/** One compact duration convention for both cycle resets and Reset-credit expiry. */
export function quotaTimeLeft(at: number, now: number) {
  const remaining = Math.max(0, at - now);
  const days = remaining / 86400000, hours = remaining / 3600000;
  if (days >= 1) return `${days.toFixed(1)}天`;
  if (hours >= 1) return `${hours.toFixed(1)}小时`;
  return `${Math.ceil(remaining / 60000)}分钟`;
}
export function quotaCreditExpiryHue(at: number, now: number) {
  const days = (at - now) / 86400000;
  return 5 + 39 * Math.max(0, Math.min(1, (days - 1) / 6));
}
/** Use the final 40% of the source's cycle, regardless of its duration. */
export function quotaResetUrgency(at: number, now: number, cycleMs: number | undefined) {
  if (!cycleMs || cycleMs < 0 || at <= now) return 0;
  return Math.max(0, Math.min(1, 1 - (at - now) / (cycleMs * .4)));
}
export const quotaValue = (value: number | null, track: QuotaTrack) => value === null ? "暂无读数"
  : track.unit === "%" ? `${value.toFixed(1)}%`
  : `${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })} ${track.unit}`;

const creditNumber = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
export function quotaBalanceLabel(balance: QuotaBalance, format: "remaining" | "withLimit" = "remaining") {
  const remaining = creditNumber.format(balance.remaining);
  return `${remaining}${format === "withLimit" ? ` / ${creditNumber.format(balance.limit)}` : ""} 积分`;
}

/** The source adapter is the only boundary between quota records and shared Timeline. */
export function quotaCapture(dataset: QuotaDataset): Capture {
  const epochMs = dataset.startMs;
  const bounds = { start: ((dataset.historyStartMs ?? epochMs) - epochMs) / 1000, end: (dataset.endMs - epochMs) / 1000 };
  const capture: Capture = {
    kind: "recorded", source: dataset.label, epoch: new Date(epochMs).toISOString(), bounds,
    samplePeriod: dataset.samplePeriodSeconds, maxSampleSpan: dataset.samplePeriodSeconds,
    initialView: { start: Math.max(bounds.start, bounds.end - 86400), end: bounds.end },
    apps: [], activity: [], afk: [], background: [], media: [], events: [],
    metrics: dataset.samples.map(sample => ({
      time: (sample.at - epochMs) / 1000, subject: { kind: "system" as const, id: "quota" },
      end: sample.endAt === undefined ? undefined : (sample.endAt - epochMs) / 1000,
      values: Object.fromEntries(Object.entries(sample.values).map(([id, value]) => [quotaKey(id), value])),
    })),
    metricOverrides: Object.fromEntries(dataset.tracks.map(track => [quotaKey(track.id), {
      name: track.name, unit: track.unit, max: track.max, color: track.color,
    }])),
    metricGroups: [],
    metricMarkers: [
      ...dataset.resets.map(reset => ({
        id: reset.id, key: quotaKey(reset.trackId), time: (reset.at - epochMs) / 1000,
        kind: reset.kind, icon: "rotate" as const, label: reset.kind === "confirmed" ? "已重置" : "自动重置",
      })),
      ...(dataset.failures ?? []).flatMap(failure => {
        const errorText = failure.error?.trim();
        const detail = errorText
          ? (failure.errorCode && !errorText.includes(failure.errorCode) ? `${errorText} (${failure.errorCode})` : errorText)
          : failure.errorCode || "未知错误";
        return dataset.tracks
          .filter(track => track.accountId === failure.accountId)
          .map(track => ({
            id: `${failure.id}:${track.id}`,
            key: quotaKey(track.id),
            time: (failure.at - epochMs) / 1000,
            kind: "failure" as const,
            label: "采集失败",
            detail,
          }));
      }),
    ],
  };
  capture.metricGroups = dataset.accounts.map(account => ({
    id: `account:${account.id}`, name: quotaAccountName(account),
    subtitle: [account.plan, accountStatus[account.status], ...(account.resetsRemaining !== undefined ? [`Reset ${account.resetsRemaining} 次`] : [])].filter(Boolean).join(" · "),
    tracks: dataset.tracks.filter(track => track.accountId === account.id).map(track => ({
      id: track.id, name: quotaTrackName(track), keys: [quotaKey(track.id)],
      subtitle: `剩余 ${quotaValue(metricAt(capture, bounds.end - .001, quotaKey(track.id)), track)}`,
    })),
  }));
  return capture;
}
