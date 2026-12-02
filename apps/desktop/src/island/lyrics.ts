export type LyricLine = { at: number; text: string; translation?: string };
export type LyricsResponse = {
  synced: boolean;
  lines: LyricLine[];
  plain: string;
  source: string;
  status: "ok" | "not_found" | "incomplete" | "error";
  message?: string | null;
};
// Multiple timestamps, fractional seconds, translations at the same timestamp and LRC offset.
export function parseLrc(raw: string): LyricLine[] {
  if (raw.length > 512_000) throw new Error("歌词文件过大（上限 500 KB）");
  const parsedOffset = Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0);
  const offset = Number.isFinite(parsedOffset) ? parsedOffset : 0;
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
  if (
    position === null ||
    !Number.isFinite(position) ||
    !Number.isFinite(offset)
  )
    return -1;
  let lo = 0,
    hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].at <= position + offset) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export function currentLyric(
  lines: LyricLine[],
  position: number | null,
  offset = 0,
): { index: number; line: LyricLine } | null {
  const index = lyricIndex(lines, position, offset);
  if (index < 0 || index >= lines.length) return null;
  return { index, line: lines[index] };
}

export function hasEffectiveLyrics(lines: LyricLine[], plain = "") {
  const timedCount = lines.filter((line) => line.text.trim().length > 0).length;
  if (timedCount > 1) return true;
  if (timedCount === 1) return false;
  const plainCount = plain
    .split(/\r?\n/)
    .filter((row) => row.trim().length > 0).length;
  return plainCount > 1;
}

// UTF-8 is preferred; Windows-created Chinese LRCs also commonly use GB18030.
export function decodeLyrics(bytes: ArrayBuffer): string {
  if (bytes.byteLength > 512_000)
    throw new Error("歌词文件过大（上限 500 KB）");
  const view = new Uint8Array(bytes);
  if (view[0] === 0xff && view[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(view);
  if (view[0] === 0xfe && view[1] === 0xff)
    return new TextDecoder("utf-16be").decode(view);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(view);
  } catch {
    return new TextDecoder("gb18030", { fatal: true }).decode(view);
  }
}

// Bound bytes while receiving instead of checking only after allocating the whole response.
export async function readLyricsResponse(
  response: Response,
  limit = 512_000,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("歌词响应为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("歌词响应过大");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let cursor = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
