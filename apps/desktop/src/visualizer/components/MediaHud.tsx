import { useEffect, useState } from "react";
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
  media,
  artwork,
  lyrics,
}: {
  media: ReturnType<typeof useMedia>;
  artwork: { url: string; accent: string | null; onError: () => void };
  lyrics: LyricsState;
}) {
  const track = media.snapshot?.track ?? null;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!track?.playing || media.stale) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [track?.playing, media.stale]);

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

  return (
    <aside className="vis-media-hud" aria-label="正在播放媒体信息">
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
          <div className="vis-progress-track">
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
