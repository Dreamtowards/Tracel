import { useEffect, useRef, useState } from "react";
import {
  decodeLyrics,
  readLyricsResponse,
  lyricIndex,
  parseLrc,
  type LyricLine,
} from "./lyrics";
import type { MediaTrack } from "./mediaModel";

export default function Lyrics({
  track,
  position,
  active,
  onSeek,
}: {
  track: MediaTrack | null | undefined;
  position: number | null;
  active: boolean;
  onSeek?: (position: number) => void;
}) {
  const [lines, setLines] = useState<LyricLine[]>([]);
  const [plain, setPlain] = useState("");
  const [offset, setOffset] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [following, setFollowing] = useState(true);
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
    setFollowing(true);
    setMessage("");
    return () => {
      generation.current++;
      request.current?.abort();
    };
  }, [track?.key]);
  useEffect(() => {
    const node = list.current;
    const line = node?.querySelector<HTMLElement>('[data-current="true"]');
    if (!active || !following || !node || !line) return;
    const top =
      node.scrollTop +
      line.getBoundingClientRect().top -
      node.getBoundingClientRect().top -
      node.clientHeight / 2 +
      line.offsetHeight / 2;
    node.scrollTo({
      top,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }, [index, active, following, lines]);
  const load = (raw: string) => {
    const parsed = parseLrc(raw);
    setLines(parsed);
    setPlain(parsed.length ? "" : raw);
    setOffset(0);
    setFollowing(true);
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
      const raw = await readLyricsResponse(response);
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
              const raw = decodeLyrics(await file.arrayBuffer());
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
      <div
        ref={list}
        className="island-lyrics-scroll"
        tabIndex={lines.length ? 0 : -1}
        aria-label="歌词内容"
        onWheel={() => setFollowing(false)}
        onTouchStart={() => setFollowing(false)}
        onKeyDown={(event) => {
          if (
            [
              "ArrowUp",
              "ArrowDown",
              "PageUp",
              "PageDown",
              "Home",
              "End",
            ].includes(event.key)
          )
            setFollowing(false);
        }}
      >
        {lines.length ? (
          lines.map((line, i) => (
            <p
              key={line.at}
              data-current={i === index}
              className={i === index ? "current" : ""}
            >
              {onSeek && track?.canSeek ? (
                <button
                  className="island-lyric-line"
                  aria-current={i === index ? "true" : undefined}
                  title="跳转到这一句"
                  onClick={() => {
                    onSeek(Math.max(0, line.at - offset));
                    setFollowing(true);
                  }}
                >
                  {line.text || "♪"}
                </button>
              ) : (
                line.text || "♪"
              )}
            </p>
          ))
        ) : (
          <p className="island-lyrics-empty">{plain || "尚未载入歌词"}</p>
        )}
      </div>
      {!following && lines.length > 0 && (
        <button
          className="island-lyrics-follow"
          onClick={() => setFollowing(true)}
        >
          回到当前歌词
        </button>
      )}
      {lines.length > 0 && (
        <div className="island-lyrics-offset">
          <button
            aria-label="歌词延后半秒"
            onClick={() => setOffset((v) => Math.max(-30_000, v - 500))}
          >
            −
          </button>
          <span>同步 {(offset / 1000).toFixed(1)}s</span>
          <button
            aria-label="歌词提前半秒"
            onClick={() => setOffset((v) => Math.min(30_000, v + 500))}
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
