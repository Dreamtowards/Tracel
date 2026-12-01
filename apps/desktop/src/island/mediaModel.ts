export type MediaTrack = {
  key: string;
  source: string;
  songId?: number | null;
  title: string;
  artist: string;
  album: string;
  playing: boolean;
  rate: number;
  positionMs: number | null;
  durationMs: number | null;
  canToggle: boolean;
  canPrevious: boolean;
  canNext: boolean;
  canSeek: boolean;
  artwork: { mime: string; bytes: number[] } | null;
};
export type MediaSnapshot = {
  capturedAtMs: number;
  track: MediaTrack | null;
  volumePercent: number | null;
  muted: boolean | null;
  outputDevice?: { id: string; name: string } | null;
};
export type MediaAction =
  | "toggle"
  | "previous"
  | "next"
  | "seek"
  | "volume"
  | "mute";

export function mediaPosition(snapshot: MediaSnapshot | null, now: number) {
  const track = snapshot?.track;
  if (!track || track.positionMs === null || track.durationMs === null)
    return null;
  const elapsed = track.playing
    ? Math.max(0, now - snapshot!.capturedAtMs) * track.rate
    : 0;
  return Math.max(0, Math.min(track.durationMs, track.positionMs + elapsed));
}
export function mediaTime(ms: number | null | undefined) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—:—";
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const COVER_PALETTES: readonly [string, string][] = [
  ["#ff5e62", "#ff9966"],
  ["#56ccf2", "#2f80ed"],
  ["#a855f7", "#ec4899"],
  ["#34d399", "#1078c8"],
  ["#fbbf24", "#ef4444"],
];

export function coverGradient(title: string): [string, string] {
  let h = 2166136261;
  for (let i = 0; i < title.length; i++) {
    h ^= title.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return COVER_PALETTES[h % COVER_PALETTES.length];
}
