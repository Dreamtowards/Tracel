import type { QuotaStatus } from "@tracel/quota/local";
export const quotaProviders = [
  "codex",
  "cursor",
  "antigravity",
  "qoder",
  "opencode-go",
] as const;
export type QuotaProvider = (typeof quotaProviders)[number];
export const providerLabels: Record<QuotaProvider, string> = {
  codex: "Codex",
  cursor: "Cursor",
  antigravity: "Antigravity",
  qoder: "Qoder",
  "opencode-go": "OpenCode Go",
};
export type QuotaDetail = {
  provider: string;
  accountId: string;
  accountName: string;
  windowId: string;
  name: string;
  remaining: number;
  resetsAt: number | null;
  stale: boolean;
};
export function providerWindows(
  status: QuotaStatus | undefined,
  provider: string,
) {
  const latest = status?.latest.find((item) => item.provider === provider);
  const reading =
    latest?.reading ?? status?.previousReadings[provider]?.reading;
  return reading?.windows ?? [];
}
export function providerQuota(
  status: QuotaStatus | undefined,
  provider: string,
  windowId: string | undefined,
  now: number,
): QuotaDetail | null {
  if (!status?.enabled.includes(provider)) return null;
  const latest = status.latest.find((item) => item.provider === provider);
  const previous = status.previousReadings[provider];
  const reading = latest?.reading ?? previous?.reading;
  const at = latest?.reading ? latest.at : previous?.at;
  if (!reading) return null;
  const valid = reading.windows.filter(
    (w) =>
      Number.isFinite(w.remaining) && w.remaining >= 0 && w.remaining <= 100,
  );
  const window = windowId
    ? valid.find((w) => w.id === windowId)
    : [...valid].sort((a, b) => a.remaining - b.remaining)[0];
  if (!window) return null;
  return {
    provider,
    accountId: reading.accountId,
    accountName: reading.accountName || "账号未识别",
    windowId: window.id,
    name: window.name,
    remaining: window.remaining,
    resetsAt:
      typeof window.resetsAt === "number" &&
      Number.isFinite(window.resetsAt) &&
      window.resetsAt > 0
        ? window.resetsAt
        : null,
    stale:
      !latest?.reading ||
      !!latest?.error ||
      at == null ||
      !Number.isFinite(at) ||
      at > now ||
      now - at > 600_000,
  };
}
export function resetLabel(detail: QuotaDetail | null, now: number) {
  if (!detail) return "暂无读数";
  if (detail.stale) return "上次读数";
  if (detail.resetsAt === null) return "重置时间未知";
  const seconds = Math.ceil((detail.resetsAt - now) / 1000);
  if (seconds <= 0) return "等待额度刷新";
  if (seconds < 60) return "不足 1 分钟重置";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟后重置`;
  const hours = Math.floor(minutes / 60),
    remainder = minutes % 60;
  if (hours >= 24)
    return `${Math.floor(hours / 24)} 天${hours % 24 ? ` ${hours % 24} 小时` : ""}后重置`;
  return `${hours} 小时${remainder ? ` ${remainder} 分钟` : ""}后重置`;
}
