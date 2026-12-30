import { quotaProviderName, quotaTrackName, type QuotaAccount, type QuotaBalance, type QuotaCadence, type QuotaDataset, type QuotaFailure, type QuotaTrack } from "./model";

type QuotaWindow = {
  id: string; name: string; remaining: number; resetsAt: number | null; cycleMs?: number;
  cadence?: QuotaCadence;
  balance?: QuotaBalance;
};

export type QuotaSnapshot = {
  provider: string; at: number; durationMs: number; executable: string | null;
  errorCode: string | null; error: string | null;
  reading: null | {
    accountId: string; accountName: string; plan: string;
    windows: QuotaWindow[];
    resetCredits: {expiresAt: number | null}[] | null;
  };
};
export type QuotaStatus = {
  databasePath: string; enabled: string[]; busy: string[]; queued: string[]; latest: QuotaSnapshot[];
  previousReadings: Record<string, { at: number; reading: NonNullable<QuotaSnapshot["reading"]> }>;
  storageError: string | null; revision: number; historyCursor: number; nextCheckAt: Record<string, number>;
  firstObservationAt: number | null;
};
const colors: Record<string, string> = {codex: "#a4b5e0", cursor: "#d0b786", antigravity: "#8ac7be", qoder: "#a3d2ac", "opencode-go": "#b6aecb"};
const hourMs = 3_600_000;
const periods: Record<QuotaCadence, { pattern: RegExp; label: string; cycleMs?: number }> = {
  fiveHours: { pattern: /(?:\b(?:5|five)[\s-]*(?:h(?:ours?)?)\b|5\s*小时)/i, label: "5 小时", cycleMs: 5 * hourMs },
  weekly: { pattern: /(?:\bweekly\b|\b7[\s-]*days?\b|每周)/i, label: "每周", cycleMs: 7 * 24 * hourMs },
  daily: { pattern: /(?:\bdaily\b|\b24[\s-]*hours?\b|每日)/i, label: "每日", cycleMs: 24 * hourMs },
  monthly: { pattern: /(?:\bmonthly\b|每月)/i, label: "每月" },
  thirtyDays: { pattern: /(?:\b30[\s-]*days?\b|30\s*天)/i, label: "30 天", cycleMs: 30 * 24 * hourMs },
};
const windowPeriods = Object.values(periods);

function monthlyCycleMs(reset: number | null) {
  if (reset === null || !Number.isFinite(reset)) return undefined;
  const start = new Date(reset);
  const day = start.getUTCDate();
  const previousMonthDays = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 0)).getUTCDate();
  start.setUTCMonth(start.getUTCMonth() - 1, Math.min(day, previousMonthDays));
  const duration = reset - start.getTime();
  return duration > 0 ? duration : undefined;
}

function windowAppearance(provider: string, window: QuotaWindow): Pick<QuotaTrack, "name" | "periodLabel" | "cycleMs" | "quotaGroup"> {
  const reported = window.cadence ? periods[window.cadence] : undefined;
  if (provider === "codex") {
    const separator = window.name.lastIndexOf(" · ");
    if (separator !== -1) {
      const family = window.name.slice(0, separator).trim();
      const periodLabel = reported?.label ?? window.name.slice(separator + 3).trim();
      return { name: family.toLowerCase() === "codex" ? periodLabel : family, periodLabel, cycleMs: reported?.cycleMs };
    }
    if (!reported && windowPeriods.some(period => period.label === window.name)) return { name: window.name, periodLabel: window.name };
  }
  if (provider === "antigravity") {
    const [group, ...parts] = window.name.split(" · ");
    const raw = (parts.join(" · ") || group).replace(/[_-]/g, " ");
    const period = reported ?? windowPeriods.find(item => item.pattern.test(raw));
    const shorten = (value: string) => (period ? value.replace(period.pattern, "") : value)
      .replace(/\b(?:limited|limits?|remaining|quota|buckets?)\b/gi, "")
      .replace(/\bmodels\b/gi, "模型").replace(/[\s·]+/g, " ").replace(/^[\s-]+|[\s-]+$/g, "");
    const family = shorten(group);
    const bucket = shorten(raw);
    const distinctBucket = bucket && !family.toLowerCase().includes(bucket.toLowerCase());
    const name = distinctBucket ? bucket : family || period?.label || "模型额度";
    return { name, periodLabel: period?.label, quotaGroup: parts.length ? group.trim().toLowerCase() : undefined,
      cycleMs: period?.label === "每月" ? monthlyCycleMs(window.resetsAt) : period?.cycleMs };
  }
  if (reported) return { name: window.name, periodLabel: reported.label,
    cycleMs: window.cadence === "monthly" ? monthlyCycleMs(window.resetsAt) : reported.cycleMs };
  // Cursor's legacy individual usage buckets renew with its monthly allowance.
  if (provider === "cursor") return { name: window.name, periodLabel: "每月", cycleMs: monthlyCycleMs(window.resetsAt) };
  if (provider === "opencode-go") {
    const period = windowPeriods.find(period => period.label === window.name);
    return { name: window.name, periodLabel: period?.label,
      cycleMs: period?.label === "每月" ? monthlyCycleMs(window.resetsAt) : period?.cycleMs };
  }
  return { name: window.name };
}

/** Project measured snapshots only. Attempts break support; account switches never merge histories. */
export function localQuotaDataset(snapshots: QuotaSnapshot[], now: number): QuotaDataset {
  const accounts = new Map<string, QuotaAccount>();
  const tracks = new Map<string, QuotaTrack>();
  const active = new Map<string, string>();
  const resets = new Map<string, QuotaDataset["resets"][number]>();
  const failures: QuotaFailure[] = [];
  const samples: QuotaDataset["samples"] = [];
  const previous = new Map<string, QuotaDataset["samples"][number]>();
  let latestSuccessMs: number | undefined;
  for (const snapshot of [...snapshots].sort((a,b)=>a.at-b.at)) {
    const preceding = previous.get(snapshot.provider);
    if (preceding) preceding.endAt = Math.min(preceding.at + 300000, snapshot.at);
    const reading = snapshot.reading;
    const id = reading ? `${snapshot.provider}:${reading.accountId}` : active.get(snapshot.provider);
    if (!id) continue;
    const values: Record<string, number | null> = {};
    let resetAtByTrack: Record<string, number> | undefined;
    for (const track of tracks.values()) if (track.accountId === id) values[track.id] = null;
    if (reading) {
      active.set(snapshot.provider, id);
      latestSuccessMs = snapshot.at;
      const expiries = reading.resetCredits?.every(c=>c.expiresAt !== null) ? reading.resetCredits.map(c=>c.expiresAt!) : undefined;
      const lastKnownResetCredits = expiries?.length
        ? { at: snapshot.at, count: expiries.length, expiriesMs: expiries }
        : reading.resetCredits?.length === 0 ? undefined : accounts.get(id)?.lastKnownResetCredits;
      accounts.set(id, {id, name: quotaProviderName(snapshot.provider), identity: reading.accountName, provider: snapshot.provider, plan: reading.plan, status: "enabled",
        lastSuccessfulAtMs: snapshot.at,
        resetExpiriesMs: reading.resetCredits?.flatMap(c=>c.expiresAt === null ? [] : [c.expiresAt]),
        resetsRemaining: reading.resetCredits?.length, resetExpiresAtMs: expiries?.length ? Math.min(...expiries) : undefined, lastKnownResetCredits});
      for (const window of reading.windows) {
        const key = `${id}:${window.id}`;
        // Older Codex snapshots already encode the exact cycle in the window ID.
        const legacyMinutes = snapshot.provider === "codex" ? Number(/:(\d+)$/.exec(window.id)?.[1]) : NaN;
        const appearance = windowAppearance(snapshot.provider, window);
        const cycleMs = window.cycleMs ?? (Number.isSafeInteger(legacyMinutes * 60_000) && legacyMinutes > 0
          ? legacyMinutes * 60_000 : appearance.cycleMs ?? tracks.get(key)?.cycleMs);
        const reportedReset = window.resetsAt !== null && Number.isFinite(window.resetsAt) ? window.resetsAt : undefined;
        const lastKnownReset = reportedReset === undefined ? tracks.get(key)?.lastKnownReset : { at: reportedReset, sampledAt: snapshot.at };
        tracks.set(key, {id:key,accountId:id,...appearance,unit:"%",max:100,color:colors[snapshot.provider] ?? "#b6aecb",cycleMs,
          lastReading: { at: snapshot.at, remaining: window.remaining, ...(window.balance ? { balance: window.balance } : {}) },
          ...(lastKnownReset && { lastKnownReset }) });
        values[key] = window.remaining;
        if (reportedReset !== undefined) {
          (resetAtByTrack ??= {})[key] = reportedReset;
          resets.set(key, {id:`reset:${key}`,trackId:key,at:reportedReset,kind:"projected"});
        } else resets.delete(key);
      }
    } else {
      const account = accounts.get(id);
      if (account) account.lastFailedAtMs = snapshot.at;
      failures.push({
        id: `failure:${id}:${snapshot.at}:${failures.length}`,
        accountId: id,
        at: snapshot.at,
        ...(snapshot.errorCode ? { errorCode: snapshot.errorCode } : {}),
        ...(snapshot.error ? { error: snapshot.error } : {}),
      });
    }
    const sample = {at:snapshot.at,endAt:snapshot.at+300000,values,resetAtByTrack,
      // An account switch is a hard boundary, including a later switch back.
      breakInterpolation: [...tracks.values()].filter(t => accounts.get(t.accountId)?.provider === snapshot.provider && t.accountId !== id).map(t=>t.id)};
    samples.push(sample);
    previous.set(snapshot.provider, sample);
  }
  const byProvider = new Map<string, QuotaAccount[]>();
  for (const account of accounts.values()) {
    const group = byProvider.get(account.provider) ?? [];
    group.push(account);
    byProvider.set(account.provider, group);
  }
  for (const group of byProvider.values()) {
    if (group.length > 1) group.forEach((account, index) => { account.name += ` ${index + 1}`; });
  }
  const start = Math.max(0, Math.floor(((samples[0]?.at ?? now) - 3600000) / 86400000) * 86400000);
  return {mode:"connected",label:"本地额度记录 · quota.sqlite3",startMs:0,historyStartMs:start,endMs:Math.max(start+1000,now),samplePeriodSeconds:300,
    latestSuccessMs,accounts:[...accounts.values()],tracks:[...tracks.values()],samples,resets:[...resets.values()],...(failures.length ? { failures } : {})};
}

export function localQuotaWindowName(provider: string, window: QuotaWindow) {
  return quotaTrackName(windowAppearance(provider, window));
}
