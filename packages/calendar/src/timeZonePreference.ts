export const TIME_ZONE_PREF_KEY = "tracel.calendar.timeZone";
type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

export function parseTimeZonePreference(value: string | null): string | null {
  if (!value || value === "system") return null;
  try {
    const canonical = new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
    // Event time zones use IANA names; numeric offsets cannot describe DST rules.
    return canonical === "UTC" || canonical.includes("/") ? value : null;
  } catch {
    return null;
  }
}

export function readTimeZonePreference(storage?: PreferenceStorage): string | null {
  try { return parseTimeZonePreference((storage ?? localStorage).getItem(TIME_ZONE_PREF_KEY)); }
  catch { return null; }
}

export function saveTimeZonePreference(value: string | null, storage?: PreferenceStorage): void {
  try { (storage ?? localStorage).setItem(TIME_ZONE_PREF_KEY, value ?? "system"); }
  catch { /* Keep the selected time zone in memory when storage is unavailable. */ }
}
