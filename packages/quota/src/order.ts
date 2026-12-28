import type { QuotaAccount, QuotaDataset, QuotaTrack } from "./model";

export const QUOTA_ACCOUNT_ORDER_KEY = "quota.account-order";
export const QUOTA_LANE_ORDER_KEY = "quota.lane-order";

export function sortByOrder<T extends { id: string }>(items: readonly T[], order: readonly string[]): T[] {
  if (!order.length) return [...items];
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...items].sort((a, b) => {
    const rankA = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const rankB = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return rankA - rankB;
  });
}

export function reorderIds(ids: readonly string[], fromId: string, toIndex: number): string[] {
  const fromIndex = ids.indexOf(fromId);
  if (fromIndex < 0) return [...ids];
  const next = ids.filter((id) => id !== fromId);
  const insertAt = toIndex > fromIndex ? toIndex - 1 : toIndex;
  next.splice(Math.max(0, Math.min(next.length, insertAt)), 0, fromId);
  return next;
}

export function applyQuotaOrder(
  dataset: QuotaDataset,
  accountOrder: readonly string[],
  laneOrder: Readonly<Record<string, readonly string[]>>,
): QuotaDataset {
  const accounts: QuotaAccount[] = sortByOrder(dataset.accounts, accountOrder);
  const tracksByAccount = new Map<string, QuotaTrack[]>();
  for (const track of dataset.tracks) {
    const list = tracksByAccount.get(track.accountId);
    if (list) list.push(track);
    else tracksByAccount.set(track.accountId, [track]);
  }
  const tracks: QuotaTrack[] = [];
  for (const account of accounts) {
    const group = tracksByAccount.get(account.id);
    if (group) tracks.push(...sortByOrder(group, laneOrder[account.id] ?? []));
  }
  return { ...dataset, accounts, tracks };
}

export function readAccountOrder(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(QUOTA_ACCOUNT_ORDER_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function readLaneOrder(): Record<string, string[]> {
  try {
    const parsed = JSON.parse(localStorage.getItem(QUOTA_LANE_ORDER_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, string[]> = {};
    for (const [accountId, ids] of Object.entries(parsed)) {
      if (Array.isArray(ids)) result[accountId] = ids.filter((id): id is string => typeof id === "string");
    }
    return result;
  } catch {
    return {};
  }
}
