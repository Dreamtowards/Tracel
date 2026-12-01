import type { IslandSnapshot, IslandPage } from "./model";
import { batteryStatus, percent } from "./model";
import { providerQuota, providerWindows } from "./quotaWidgets";
export type ActivityCandidate = {
  id: string;
  title: string;
  detail: string;
  page: IslandPage;
  priority: number;
  ongoing: boolean;
};
export type ActivityEntry = ActivityCandidate & { firstSeen: number };
export type ActivityQueueState = {
  entries: ActivityEntry[];
  suppression: Record<string, { until: number | null }>;
};
export const emptyQueue = (): ActivityQueueState => ({
  entries: [],
  suppression: {},
});
export function activityCandidates(
  snapshot: IslandSnapshot | null,
  focusFinished: boolean,
  now: number,
): ActivityCandidate[] {
  const result: ActivityCandidate[] = [];
  const battery = batteryStatus(snapshot, now);
  if (
    battery?.present === true &&
    battery.pluggedIn === false &&
    battery.charging !== true &&
    percent(battery.percent) !== "—" &&
    battery.percent! <= 20
  )
    result.push({
      id: "battery:low",
      title: battery.percent! <= 10 ? "电量即将耗尽" : "电量偏低",
      detail: `剩余 ${percent(battery.percent)} · 使用电池`,
      page: "overview",
      priority: battery.percent! <= 10 ? 100 : 60,
      ongoing: false,
    });
  for (const provider of snapshot?.quota.enabled ?? []) {
    for (const window of providerWindows(snapshot?.quota, provider)) {
      const quota = providerQuota(snapshot?.quota, provider, window.id, now);
      if (
        !quota ||
        quota.stale ||
        quota.remaining > 10 ||
        (quota.resetsAt !== null && quota.resetsAt <= now)
      )
        continue;
      result.push({
        id: `quota:${JSON.stringify([provider, quota.accountId, quota.windowId])}`,
        title: "额度即将用尽",
        detail: `${provider} · ${quota.name} · 剩余 ${percent(quota.remaining)}`,
        page: "quota",
        priority: quota.remaining <= 5 ? 85 : 50,
        ongoing: false,
      });
    }
  }
  for (const name of snapshot?.microphone?.apps ?? [])
    result.push({
      id: `microphone:${name}`,
      title: "麦克风使用中",
      detail: name,
      page: "overview",
      priority: 70,
      ongoing: true,
    });
  if (focusFinished)
    result.push({
      id: "focus:complete",
      title: "专注计时已完成",
      detail: "这一轮专注结束了，休息一下",
      page: "focus",
      priority: 90,
      ongoing: false,
    });
  return [...new Map(result.map((item) => [item.id, item])).values()]
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 32);
}
export function reconcileQueue(
  previous: ActivityQueueState,
  candidates: ActivityCandidate[],
  now: number,
): ActivityQueueState {
  const active = new Set(candidates.map((c) => c.id));
  const suppression = Object.fromEntries(
    Object.entries(previous.suppression)
      .filter(([id, rule]) =>
        rule.until === null ? active.has(id) : rule.until > now,
      )
      .slice(-128),
  );
  const entries = candidates
    .filter((c) => !suppression[c.id])
    .map((c) => ({
      ...c,
      firstSeen:
        previous.entries.find((old) => old.id === c.id)?.firstSeen ?? now,
    }))
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        a.firstSeen - b.firstSeen ||
        a.id.localeCompare(b.id),
    );
  const next = { entries, suppression };
  return JSON.stringify(next) === JSON.stringify(previous) ? previous : next;
}
export function suppressActivity(
  previous: ActivityQueueState,
  id: string,
  mode: "dismiss" | "snooze",
  now: number,
): ActivityQueueState {
  if (!previous.entries.some((entry) => entry.id === id)) return previous;
  return {
    entries: previous.entries.filter((entry) => entry.id !== id),
    suppression: {
      ...previous.suppression,
      [id]: { until: mode === "snooze" ? now + 10 * 60_000 : null },
    },
  };
}
