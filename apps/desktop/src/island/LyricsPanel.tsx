import { useEffect, useRef, useState } from "react";
import { lyricIndex, parseLrc, type LyricLine } from "./lyrics";
import type { MediaTrack } from "./mediaModel";

export default function Lyrics({
  track,
  position,
  active,
}: {
  track: MediaTrack | null | undefined;
  position: number | null;
  active: boolean;
}) {
  const [lines, setLines] = useState<LyricLine[]>([]);
  const [plain, setPlain] = useState("");
  const [offset, setOffset] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const index = lyricIndex(lines, position, offset);
  useEffect(() => {
    generation.current++;
    request.current?.abort();
    setBusy(false);
    setLines([]);
    setPlain("");
    setOffset(0);
    setMessage("");
    return () => {
      generation.current++;
      request.current?.abort();
    };
  }, [track?.key]);
  useEffect(() => {
    if (active)
      list.current
        ?.querySelector('[data-current="true"]')
        ?.scrollIntoView({
          block: "center",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "instant"
            : "smooth",
        });
  }, [index, active]);
  const load = (raw: string) => {
    const parsed = parseLrc(raw);
    setLines(parsed);
    setPlain(parsed.length ? "" : raw);
    setOffset(0);
  };
  const lookup = async () => {
    if (!track?.title || busy) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const expected = ++generation.current;
    const timeout = setTimeout(() => controller.abort(), 12_000);
    setBusy(true);
    setMessage("");
    try {
      const query = new URLSearchParams({
        track_name: track.title,
        artist_name: track.artist,
      });
      if (track.album) query.set("album_name", track.album);
      if (track.durationMs)
        query.set("duration", String(Math.round(track.durationMs / 1000)));
      const response = await fetch(`https://lrclib.net/api/get?${query}`, {
        signal: controller.signal,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      if (expected !== generation.current) return;
      if (response.status === 404) {
        setMessage("未找到匹配歌词，可导入本地 LRC");
        return;
      }
      if (!response.ok) throw new Error("歌词服务暂不可用");
      const raw = await response.text();
      if (raw.length > 512_000) throw new Error("歌词响应过大");
      const data = JSON.parse(raw);
      if (expected !== generation.current) return;
      const text = data.syncedLyrics || data.plainLyrics;
      if (typeof text === "string") {
        load(text);
        setMessage("来源：LRCLIB");
      } else setMessage(data.instrumental ? "纯音乐，无歌词" : "暂无歌词");
    } catch (error) {
      if (expected === generation.current)
        setMessage(
          controller.signal.aborted ? "查找已超时，请重试" : String(error),
        );
    } finally {
      clearTimeout(timeout);
      if (expected === generation.current) setBusy(false);
    }
  };
  return (
    <aside className="island-player-lyrics" aria-label="歌词">
      <div className="island-lyrics-tools">
        <button
          disabled={!track || busy}
          onClick={() => void lookup()}
          title="将歌名、歌手、专辑和时长发送给 LRCLIB 查找歌词"
        >
          {busy ? "查找中…" : "在线查找"}
        </button>
        <button disabled={!track} onClick={() => input.current?.click()}>
          导入 LRC
        </button>
        <input
          ref={input}
          type="file"
          accept=".lrc,.txt,text/plain"
          hidden
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            const expected = ++generation.current;
            request.current?.abort();
            setBusy(false);
            if (file.size > 512_000) {
              setMessage("歌词文件过大（上限 500 KB）");
              return;
            }
            try {
              const raw = await file.text();
              if (expected === generation.current) {
                load(raw);
                setMessage("本地歌词 · " + file.name);
              }
            } catch {
              if (expected === generation.current)
                setMessage("无法读取歌词文件");
            }
          }}
        />
      </div>
      <div ref={list} className="island-lyrics-scroll">
        {lines.length ? (
          lines.map((line, i) => (
            <p
              key={line.at}
              data-current={i === index}
              className={i === index ? "current" : ""}
            >
              {line.text || "♪"}
            </p>
          ))
        ) : (
          <p className="island-lyrics-empty">{plain || "尚未载入歌词"}</p>
        )}
      </div>
      {lines.length > 0 && (
        <div className="island-lyrics-offset">
          <button
            aria-label="歌词延后半秒"
            onClick={() => setOffset((v) => v - 500)}
          >
            −
          </button>
          <span>同步 {(offset / 1000).toFixed(1)}s</span>
          <button
            aria-label="歌词提前半秒"
            onClick={() => setOffset((v) => v + 500)}
          >
            ＋
          </button>
          <button onClick={() => setOffset(0)}>重置</button>
        </div>
      )}
      <small role="status">
        {message || "在线查找会发送歌曲信息至 LRCLIB"}
      </small>
    </aside>
  );
}
