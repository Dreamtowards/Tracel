import type { QuotaAccount, QuotaDataset, QuotaTrack } from "./model";

export type QuotaSnapshot = {
  provider: string; at: number; durationMs: number; executable: string | null;
  errorCode: string | null; error: string | null;
  reading: null | {
    accountId: string; accountName: string; plan: string;
    windows: {id: string; name: string; remaining: number; resetsAt: number | null}[];
    resetCredits: {expiresAt: number | null}[] | null;
  };
};
export type QuotaStatus = {
  databasePath: string; enabled: string[]; busy: string[]; latest: QuotaSnapshot[];
  storageError: string | null; revision: number;
};
const colors: Record<string, string> = {codex: "#a4b5e0", cursor: "#d0b786", antigravity: "#8ac7be"};

/** Project measured snapshots only. Attempts break support; account switches never merge histories. */
export function localQuotaDataset(snapshots: QuotaSnapshot[], now: number): QuotaDataset {
  const accounts = new Map<string, QuotaAccount>();
  const tracks = new Map<string, QuotaTrack>();
  const active = new Map<string, string>();
  const resets = new Map<string, QuotaDataset["resets"][number]>();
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
    for (const track of tracks.values()) if (track.accountId === id) values[track.id] = null;
    if (reading) {
      active.set(snapshot.provider, id);
      latestSuccessMs = snapshot.at;
      const expiries = reading.resetCredits?.every(c=>c.expiresAt !== null) ? reading.resetCredits.map(c=>c.expiresAt!) : undefined;
      accounts.set(id, {id, name: `${snapshot.provider === "codex" ? "Codex" : snapshot.provider} · ${reading.accountName}`, provider: snapshot.provider, plan: reading.plan, status: "enabled",
        resetExpiriesMs: reading.resetCredits?.flatMap(c=>c.expiresAt === null ? [] : [c.expiresAt]),
        resetsRemaining: reading.resetCredits?.length, resetExpiresAtMs: expiries?.length ? Math.min(...expiries) : undefined});
      for (const window of reading.windows) {
        const key = `${id}:${window.id}`;
        tracks.set(key, {id:key,accountId:id,name:window.name,unit:"%",max:100,color:colors[snapshot.provider] ?? "#b6aecb"});
        values[key] = window.remaining;
        if (window.resetsAt !== null) resets.set(key, {id:`reset:${key}`,trackId:key,at:window.resetsAt,kind:"projected"});
        else resets.delete(key);
      }
    }
    const sample = {at:snapshot.at,endAt:snapshot.at+300000,values,
      // An account switch is a hard boundary, including a later switch back.
      breakInterpolation: [...tracks.values()].filter(t => accounts.get(t.accountId)?.provider === snapshot.provider && t.accountId !== id).map(t=>t.id)};
    samples.push(sample);
    previous.set(snapshot.provider, sample);
  }
  const start = Math.max(0, Math.floor(((snapshots[0]?.at ?? now) - 3600000) / 86400000) * 86400000);
  return {mode:"connected",label:"本地 CLI 额度记录 · quota.sqlite3",startMs:0,historyStartMs:start,endMs:Math.max(start+1000,now),samplePeriodSeconds:300,
    latestSuccessMs,accounts:[...accounts.values()],tracks:[...tracks.values()],samples,resets:[...resets.values()]};
}
