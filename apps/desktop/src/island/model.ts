import type {
  CollectionSettings,
  SystemObservation,
} from "@tracel/timeline/desktop/platformTypes";
import type { QuotaStatus } from "@tracel/quota/local";

export type IslandPreferences = {
  dock: "top" | "bottom";
  theme: "midnight" | "cream";
  width: number;
  height: number;
  padding: number;
};
export const defaultPreferences: IslandPreferences = {
  dock: "top",
  theme: "midnight",
  width: 460,
  height: 320,
  padding: 20,
};
export const preferencesKey = "tracel.island.preferences.v1";
export type IslandSnapshot = {
  collection: {
    settings: CollectionSettings;
    latest: SystemObservation | null;
  };
  quota: QuotaStatus;
};

export function parsePreferences(raw: string | null): IslandPreferences {
  try {
    const value = JSON.parse(raw ?? "null");
    return {
      dock: value?.dock === "bottom" ? "bottom" : "top",
      theme: value?.theme === "cream" ? "cream" : "midnight",
      ...islandSize(value?.width, value?.height),
      padding:
        typeof value?.padding === "number" && Number.isFinite(value.padding)
          ? Math.round(Math.max(12, Math.min(32, value.padding)))
          : defaultPreferences.padding,
    };
  } catch {
    return { ...defaultPreferences };
  }
}

export function islandSize(width: unknown, height: unknown) {
  return {
    width:
      typeof width === "number" && Number.isFinite(width)
        ? Math.round(Math.max(340, Math.min(800, width)))
        : defaultPreferences.width,
    height:
      typeof height === "number" && Number.isFinite(height)
        ? Math.round(Math.max(260, Math.min(600, height)))
        : defaultPreferences.height,
  };
}

export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export function currentSample(snapshot: IslandSnapshot | null, now: number) {
  const sample = snapshot?.collection.latest;
  return snapshot?.collection.settings.enabled &&
    sample &&
    now >= sample.capturedAtMs &&
    now - sample.capturedAtMs <= 8_000
    ? sample
    : null;
}

export function percent(value: number | null | undefined) {
  return value != null && Number.isFinite(value) && value >= 0 && value <= 100
    ? `${Math.round(value)}%`
    : "—";
}

export function byteRate(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value < 0) return "—";
  if (value < 1024) return `${Math.round(value)} B/s`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB/s`;
  return `${(value / 1024 / 1024).toFixed(1)} MB/s`;
}

export function focusRemaining(deadline: number | null, now: number) {
  return deadline === null
    ? 0
    : Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function timerLabel(seconds: number) {
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export function quotaCards(status: QuotaStatus | undefined, now: number) {
  return (status?.latest ?? [])
    .filter((item) => status?.enabled.includes(item.provider))
    .flatMap((item) => {
      const reading =
        item.reading ?? status?.previousReadings[item.provider]?.reading;
      const at = item.reading
        ? item.at
        : status?.previousReadings[item.provider]?.at;
      return (reading?.windows ?? []).map((window) => ({
        key: `${item.provider}:${window.id}`,
        provider: item.provider,
        name: window.name,
        remaining: window.remaining,
        stale: !!item.error || at == null || now - at > 600_000,
      }));
    })
    .slice(0, 4);
}
