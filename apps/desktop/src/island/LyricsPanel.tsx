import { useEffect, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import { lyricIndex } from "./lyrics";
import type { MediaTrack } from "./mediaModel";
import type { LyricsState } from "./useLyrics";

export default function Lyrics({
  track,
  position,
  active,
  lyrics,
  onSeek,
}: {
  track: MediaTrack | null | undefined;
  position: number | null;
  active: boolean;
  lyrics: LyricsState;
  onSeek?: (position: number) => void;
}) {
  const [following, setFollowing] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const { lines, plain, synced, loading, message, offset, setOffset } = lyrics;
  const index = lyricIndex(lines, position, offset);

  useEffect(() => {
    setFollowing(true);
    setMenuOpen(false);
  }, [track?.key]);

  useEffect(() => {
    if (!active) setMenuOpen(false);
  }, [active]);

  useEffect(() => {
    if (!menuOpen) return;
    const dismiss = (event: MouseEvent) => {
      if (!popoverRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", dismiss);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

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

  return (
    <aside className="island-player-lyrics" aria-label="歌词">
      <div className="island-lyrics-actions" ref={popoverRef}>
        <button
          className={`island-lyrics-more${menuOpen ? " open" : ""}`}
          aria-label="歌词选项"
          title="歌词选项"
          aria-expanded={menuOpen}
          disabled={!track}
          onClick={() => setMenuOpen((v) => !v)}
        >
          <Ellipsis size={14} />
        </button>
        {menuOpen && (
          <div className="island-lyrics-popover" role="dialog" aria-label="歌词设置">
            <button
              disabled={!track || loading}
              onClick={() => {
                lyrics.retry();
                setMenuOpen(false);
              }}
            >
              {loading ? "正在查找…" : "重新查找歌词"}
            </button>
            <button
              disabled={!track}
              onClick={() => {
                input.current?.click();
                setMenuOpen(false);
              }}
            >
              导入本地 LRC
            </button>
            {synced && lines.length > 0 && (
              <div className="island-lyrics-offset">
                <button
                  aria-label="歌词延后半秒"
                  onClick={() => setOffset((v) => Math.max(-30_000, v - 500))}
                >
                  −0.5s
                </button>
                <span>{(offset / 1000).toFixed(1)}s</span>
                <button
                  aria-label="歌词提前半秒"
                  onClick={() => setOffset((v) => Math.min(30_000, v + 500))}
                >
                  +0.5s
                </button>
                <button onClick={() => setOffset(0)}>重置</button>
              </div>
            )}
            <small role="status">
              {message || "自动匹配网易云 / QQ / LRCLIB"}
            </small>
          </div>
        )}
        <input
          ref={input}
          type="file"
          accept=".lrc,.txt,text/plain"
          hidden
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            await lyrics.importFile(file);
            setFollowing(true);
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
        {synced && lines.length ? (
          lines.map((line, i) => {
            const isCurrent = i === index;
            const label = line.text || "♪";
            return (
              <p
                key={`${line.at}-${i}`}
                data-current={isCurrent}
                className={isCurrent ? "current" : ""}
              >
                {onSeek && track?.canSeek ? (
                  <button
                    className="island-lyric-line"
                    aria-current={isCurrent ? "true" : undefined}
                    title="跳转到这一句"
                    onClick={() => {
                      onSeek(Math.max(0, line.at - offset));
                      setFollowing(true);
                    }}
                  >
                    <span>{label}</span>
                    {line.translation && (
                      <span className="island-lyric-trans">
                        {line.translation}
                      </span>
                    )}
                  </button>
                ) : (
                  <span className="island-lyric-static">
                    <span>{label}</span>
                    {line.translation && (
                      <span className="island-lyric-trans">
                        {line.translation}
                      </span>
                    )}
                  </span>
                )}
              </p>
            );
          })
        ) : plain ? (
          <div className="island-lyrics-plain">
            {plain.split(/\r?\n/).map((row, idx) => (
              <p key={idx}>{row}</p>
            ))}
          </div>
        ) : (
          <div className="island-lyrics-empty">
            <span>
              {loading ? "正在匹配歌词…" : message || "暂无歌词"}
            </span>
            {!loading && track && (
              <div className="island-lyrics-empty-actions">
                <button onClick={() => lyrics.retry()}>重试</button>
                <button onClick={() => input.current?.click()}>导入 LRC</button>
              </div>
            )}
          </div>
        )}
      </div>

      {!following && synced && lines.length > 0 && (
        <button
          className="island-lyrics-follow"
          onClick={() => setFollowing(true)}
        >
          回到当前
        </button>
      )}
    </aside>
  );
}
