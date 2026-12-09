import { useEffect, useRef, type CSSProperties, type MouseEvent } from "react";
import { useState } from "react";
import { Disc3, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { currentLyric, hasEffectiveLyrics } from "../../island/lyrics";
import {
  coverGradient,
  mediaPosition,
  mediaTime,
} from "../../island/mediaModel";
import type { LyricsState } from "../../island/useLyrics";
import type { useMedia } from "../../island/useMedia";
import { nativeClient } from "../../native";

export default function MediaHud({
  visible = true,
  media,
  artwork,
  lyrics,
}: {
  visible?: boolean;
  media: ReturnType<typeof useMedia>;
  artwork: { url: string; accent: string | null; onError: () => void };
  lyrics: LyricsState;
}) {
  const track = media.snapshot?.track ?? null;
  const [now, setNow] = useState(Date.now);
  const trackBarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!visible || !track?.playing || media.stale) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [visible, track?.playing, media.stale]);

  const position = mediaPosition(
    media.snapshot,
    media.stale
      ? (media.snapshot?.capturedAtMs ?? now)
      : Math.max(now, media.snapshot?.capturedAtMs ?? 0),
  );
  const progressPct =
    track?.durationMs && position != null
      ? Math.max(0, Math.min(100, (position / track.durationMs) * 100))
      : 0;
  const activeLyric =
    lyrics.synced && track && hasEffectiveLyrics(lyrics.lines, lyrics.plain)
      ? currentLyric(lyrics.lines, position, lyrics.offset)
      : null;
  const [gradStart, gradEnd] = coverGradient(track?.title || "Tracel");
  const disabled = !nativeClient || media.busy || media.stale;
  const canSeek =
    !disabled && !!track?.canSeek && !!track.durationMs && track.durationMs > 0;

  const handleSeek = (event: MouseEvent<HTMLDivElement>) => {
    if (!canSeek || !trackBarRef.current || !track?.durationMs) return;
    const rect = trackBarRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const targetMs = Math.round(ratio * track.durationMs);
    void media.control("seek", targetMs);
  };

  const hudStyle = artwork.accent
    ? ({ "--vis-accent-rgb": artwork.accent } as CSSProperties)
    : undefined;

  return (
    <aside
      className={`vis-media-hud${visible ? "" : " is-hidden"}`}
      style={hudStyle}
      aria-label="正在播放媒体信息"
      aria-hidden={!visible}
    >
      <div className="vis-media-row">
        <div
          className="vis-cover"
          style={
            artwork.url
              ? undefined
              : {
                  background: `linear-gradient(135deg, ${gradStart}, ${gradEnd})`,
                }
          }
        >
          {artwork.url ? (
            <img
              src={artwork.url}
              alt={track?.title || "专辑封面"}
              onError={artwork.onError}
            />
          ) : (
            <Disc3 size={20} />
          )}
        </div>

        <div className="vis-track-meta">
          <div className="vis-track-title">
            {track?.title || (nativeClient ? "等待系统媒体播放" : "浏览器预览模式")}
          </div>
          <div className="vis-track-sub">
            {track
              ? [track.artist, track.album].filter(Boolean).join(" · ") ||
                track.source
              : nativeClient
                ? "播放任意音乐或切换至演示节拍即可驱动画面"
                : "连接 Windows 客户端后可读取 SMTC 曲目与歌词"}
          </div>
        </div>

        <div className="vis-transport">
          <button
            type="button"
            className="vis-icon-btn"
            aria-label="上一首"
            disabled={disabled || !track?.canPrevious}
            onClick={() => void media.control("previous")}
          >
            <SkipBack size={14} />
          </button>
          <button
            type="button"
            className="vis-icon-btn"
            aria-label={track?.playing ? "暂停" : "播放"}
            disabled={disabled || !track?.canToggle}
            onClick={() => void media.control("toggle")}
          >
            {track?.playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            type="button"
            className="vis-icon-btn"
            aria-label="下一首"
            disabled={disabled || !track?.canNext}
            onClick={() => void media.control("next")}
          >
            <SkipForward size={14} />
          </button>
        </div>
      </div>

      {track && (
        <div className="vis-progress-row">
          <span>{mediaTime(position)}</span>
          <div
            ref={trackBarRef}
            className={`vis-progress-track${canSeek ? " is-seekable" : ""}`}
            role={canSeek ? "slider" : undefined}
            aria-label={canSeek ? "播放进度" : undefined}
            aria-valuemin={canSeek ? 0 : undefined}
            aria-valuemax={canSeek ? track.durationMs ?? 0 : undefined}
            aria-valuenow={canSeek ? Math.round(position ?? 0) : undefined}
            onClick={handleSeek}
          >
            <div
              className="vis-progress-fill"
              style={{ width: `${progressPct.toFixed(1)}%` }}
            />
          </div>
          <span>{mediaTime(track.durationMs)}</span>
        </div>
      )}

      {activeLyric && (
        <div className="vis-lyric">
          <div>{activeLyric.line.text}</div>
          {activeLyric.line.translation && (
            <div className="vis-lyric-trans">{activeLyric.line.translation}</div>
          )}
        </div>
      )}
    </aside>
  );
}
