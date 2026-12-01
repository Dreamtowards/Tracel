import type { IslandPage, IslandSnapshot, IslandPreferences } from "./model";
import { batteryStatus } from "./model";
import type { MediaSnapshot } from "./mediaModel";

export type AutoScene = "recording" | "music" | "idle";
export function automaticScene(
  media: MediaSnapshot | null,
  snapshot: IslandSnapshot | null,
): AutoScene {
  if (media?.track?.playing) return "music";
  if (snapshot?.microphone?.available && snapshot.microphone.apps.length)
    return "recording";
  return media?.track?.playing ? "music" : "idle";
}
export function compactMediaVisible(
  media: MediaSnapshot | null,
  preferences: IslandPreferences,
): boolean {
  return (
    !!media?.track &&
    (media.track.playing ||
      (!preferences.automatic && preferences.compactMedia))
  );
}
export function scenePage(scene: AutoScene, fallback: IslandPage): IslandPage {
  return scene === "music"
    ? "media"
    : scene === "recording"
      ? "overview"
      : fallback;
}
export type EventBaseline = {
  volume: number | null;
  muted: boolean | null;
  plugged: boolean | null;
  device: string | null;
};
export type IslandEvent = {
  kind: "volume" | "power" | "device";
  title: string;
  value: number | null;
  at: number;
};
export function eventBaseline(
  media: MediaSnapshot | null,
  snapshot: IslandSnapshot | null,
  now: number,
): EventBaseline {
  const battery = batteryStatus(snapshot, now);
  const volume = media?.volumePercent;
  return {
    volume:
      typeof volume === "number" &&
      Number.isFinite(volume) &&
      volume >= 0 &&
      volume <= 100
        ? Math.round(volume)
        : null,
    muted: media?.muted ?? null,
    plugged: battery?.pluggedIn ?? null,
    device: media?.outputDevice?.id ?? null,
  };
}
// Unknown readings reset the baseline. Initial reads and recovery never create a change event.
export function detectEvents(
  previous: EventBaseline | null,
  next: EventBaseline,
  media: MediaSnapshot | null,
  now: number,
): IslandEvent[] {
  if (!previous) return [];
  const events: IslandEvent[] = [];
  if (
    previous.device !== null &&
    next.device !== null &&
    previous.device !== next.device
  )
    events.push({
      kind: "device",
      title: `音频输出 · ${media?.outputDevice?.name || "设备已切换"}`,
      value: null,
      at: now,
    });
  else if (
    (previous.muted !== null &&
      next.muted !== null &&
      previous.muted !== next.muted) ||
    (previous.volume !== null &&
      next.volume !== null &&
      previous.volume !== next.volume)
  )
    events.push({
      kind: "volume",
      title: next.muted ? "系统已静音" : `系统音量 ${next.volume ?? "—"}%`,
      value: next.muted ? 0 : next.volume,
      at: now,
    });
  if (
    previous.plugged !== null &&
    next.plugged !== null &&
    previous.plugged !== next.plugged
  )
    events.push({
      kind: "power",
      title: next.plugged ? "已接通电源" : "正在使用电池",
      value: null,
      at: now,
    });
  return events;
}
