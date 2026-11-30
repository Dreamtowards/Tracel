import type { QuotaSnapshot } from "@tracel/quota/local";

export function quotaDiagnostic(snapshot: QuotaSnapshot) {
  const { reading, executable, provider, at, durationMs, errorCode, error } = snapshot;
  // Keep standard user-local install paths useful and fall back to the filename for custom paths.
  const profile = executable?.match(/^(?:[a-z]:[\\/])users[\\/][^\\/]+(?=[\\/])/i);
  return { provider, at, durationMs, errorCode, error,
    executable: profile ? `%USERPROFILE%${executable!.slice(profile[0].length)}` : executable?.split(/[\\/]/).at(-1) ?? null,
    reading: reading && { plan: reading.plan, windows: reading.windows, resetCredits: reading.resetCredits },
  };
}

function csvCell(value: string | number | null | undefined) {
  const text = String(value ?? "");
  const safe = typeof value === "string" && /^(?:\s*[=+@-]|[\t\r\n])/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** One row per observed window or failed attempt. Empty intervals contain no invented samples. */
export function quotaCsv(snapshots: QuotaSnapshot[], startMs: number, endMs: number) {
  const lines = ["sampled_at_utc,provider,account,window,remaining_percent,remaining_amount,limit_amount,unit,reset_at_utc,status"];
  const accounts = new Map<string, number>();
  for (const snapshot of snapshots.filter(row => row.at >= startMs && row.at < endMs).sort((a, b) => a.at - b.at)) {
    const at = new Date(snapshot.at).toISOString();
    const reading = snapshot.reading;
    if (!reading) {
      lines.push([at, snapshot.provider, "", "", "", "", "", "", "", snapshot.errorCode ?? "unavailable"].map(csvCell).join(","));
      continue;
    }
    const key = JSON.stringify([snapshot.provider, reading.accountId]);
    const account = accounts.get(key) ?? accounts.size + 1;
    accounts.set(key, account);
    for (const window of reading.windows) {
      lines.push([at, snapshot.provider, account, window.name, window.remaining, window.balance?.remaining,
        window.balance?.limit, window.balance?.unit, window.resetsAt == null ? "" : new Date(window.resetsAt).toISOString(), "measured"].map(csvCell).join(","));
    }
  }
  return lines.length === 1 ? null : `\uFEFF${lines.join("\r\n")}\r\n`;
}
