export type LyricLine = { at: number; text: string };
// Multiple timestamps, fractional seconds, translations at the same timestamp and LRC offset.
export function parseLrc(raw: string): LyricLine[] {
  if (raw.length > 512_000) throw new Error("歌词文件过大（上限 500 KB）");
  const offset = Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0);
  const lines: LyricLine[] = [];
  for (const line of raw.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const stamps = [
      ...line.matchAll(/\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g),
    ];
    const text = line.replace(/\[[^\]]*\]/g, "").trim();
    for (const stamp of stamps)
      lines.push({
        at: Math.max(
          0,
          Number(stamp[1]) * 60_000 +
            Number(stamp[2]) * 1000 +
            Number((stamp[3] ?? "").padEnd(3, "0")) +
            offset,
        ),
        text,
      });
  }
  lines.sort((a, b) => a.at - b.at);
  const merged: LyricLine[] = [];
  for (const line of lines) {
    const previous = merged.at(-1);
    if (previous?.at === line.at)
      previous.text +=
        line.text && previous.text ? " / " + line.text : line.text;
    else merged.push({ ...line });
  }
  return merged;
}
export function lyricIndex(
  lines: LyricLine[],
  position: number | null,
  offset = 0,
) {
  if (position === null) return -1;
  let lo = 0,
    hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].at <= position + offset) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
