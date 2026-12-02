import { useEffect, useRef, useState, type CSSProperties } from "react";
import Lyrics from "./LyricsPanel";
import SolidIcon from "./SolidIcon";
import { islandNative } from "./useIsland";
import { useMedia } from "./useMedia";
import { currentLyric, hasEffectiveLyrics } from "./lyrics";
import type { LyricsState } from "./useLyrics";
import { coverGradient, mediaPosition, mediaTime } from "./mediaModel";

export default function MediaPage({
  active,
  media,
  artwork,
  lyrics,
  islandLyricsEnabled,
  onToggleIslandLyrics,
}: {
  active: boolean;
  media: ReturnType<typeof useMedia>;
  artwork: { url: string; accent: string | null; onError: () => void };
  lyrics: LyricsState;
  islandLyricsEnabled: boolean;
  onToggleIslandLyrics?: () => void;
}) {
  const track = media.snapshot?.track;
  const [now, setNow] = useState(Date.now);
  const seekTrack = useRef<string | null>(null);
  const [seek, setSeek] = useState<number | null>(null);
  const [volume, setVolume] = useState<number | null>(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const volumeWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) setVolumeOpen(false);
  }, [active]);

  useEffect(() => {
    if (!volumeOpen) return;
    const dismiss = (event: MouseEvent) => {
      if (!volumeWrapRef.current?.contains(event.target as Node)) {
        setVolumeOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setVolumeOpen(false);
    };
    document.addEventListener("mousedown", dismiss);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      document.removeEventListener("keydown", onKey);
    };
  }, [volumeOpen]);

  useEffect(() => {
    if (!active || !track?.playing || media.stale) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [active, track?.playing, media.stale]);

  useEffect(() => {
    setSeek(null);
  }, [track?.key]);

  const position =
    seek ??
    mediaPosition(
      media.snapshot,
      media.stale
        ? (media.snapshot?.capturedAtMs ?? now)
        : Math.max(now, media.snapshot?.capturedAtMs ?? 0),
    );
  const disabled = !islandNative || media.busy || media.stale;
  const remaining =
    track?.durationMs != null && position != null
      ? Math.max(0, track.durationMs - position)
      : null;
  const activeLyric =
    lyrics.synced && track && hasEffectiveLyrics(lyrics.lines, lyrics.plain)
      ? currentLyric(lyrics.lines, position, lyrics.offset)
      : null;
  const [gradStart, gradEnd] = track
    ? coverGradient(track.title || "Tracel")
    : ["#27272a", "#18181b"];

  const commitSeek = (value: string) => {
    const expected = seekTrack.current;
    seekTrack.current = null;
    if (disabled || (expected !== null && expected !== track?.key)) {
      setSeek(null);
      return;
    }
    setSeek(Number(value));
    void media.control("seek", Number(value)).finally(() => setSeek(null));
  };

  const commitVolume = (value: string) => {
    if (disabled) {
      setVolume(null);
      return;
    }
    setVolume(Number(value));
    void media.control("volume", Number(value)).finally(() => setVolume(null));
  };

  const sliderKey = (key: string) =>
    [
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
      "PageUp",
      "PageDown",
    ].includes(key);

  const progressPct = track?.durationMs
    ? Math.min(100, (100 * (position ?? 0)) / track.durationMs)
    : 0;
  const currentVol = volume ?? media.snapshot?.volumePercent ?? 0;

  return (
    <section
      aria-label="音乐播放器"
      className={`island-player${lyricsOpen ? " with-lyrics" : ""}`}
      style={
        artwork.accent
          ? ({ "--art-accent": artwork.accent } as CSSProperties)
          : undefined
      }
    >
      <div className="island-player-glow" aria-hidden="true" />
      <div className="island-player-main">
        <div className="island-player-track">
          <div
            className="island-player-art"
            data-playing={!!track?.playing && !media.stale}
            style={
              !artwork.url && track
                ? {
                    background: `linear-gradient(135deg, ${gradStart}, ${gradEnd})`,
                  }
                : undefined
            }
          >
            {artwork.url ? (
              <img src={artwork.url} alt="" onError={artwork.onError} />
            ) : (
              <SolidIcon name="music" size={lyricsOpen ? 20 : 24} />
            )}
          </div>
          <div className="island-player-metadata">
            <strong title={track?.title}>{track?.title || "暂无音乐"}</strong>
            <span>
              {media.stale && track ? "上次播放 · " : ""}
              {track?.artist || track?.source || "等待播放器"}
            </span>
            {!lyricsOpen && activeLyric?.line.text && (
              <button
                className="island-player-lyric-preview"
                title="展开歌词"
                onClick={() => setLyricsOpen(true)}
              >
                {activeLyric.line.text}
              </button>
            )}
          </div>
        </div>

        <div className="island-player-progress">
          <span className="time-elapsed" aria-label="已播放时间">
            {mediaTime(position)}
          </span>
          <input
            aria-label="播放进度"
            type="range"
            min="0"
            max={track?.durationMs ?? 1}
            step="1000"
            value={position ?? 0}
            style={
              {
                "--range-progress": `${progressPct}%`,
              } as CSSProperties
            }
            disabled={disabled || !track?.canSeek || track.durationMs == null}
            onPointerDown={() => {
              seekTrack.current = track?.key ?? null;
            }}
            onKeyDown={(event) => {
              if (sliderKey(event.key) && seekTrack.current === null)
                seekTrack.current = track?.key ?? null;
            }}
            onChange={(event) => setSeek(Number(event.target.value))}
            onPointerUp={(event) => commitSeek(event.currentTarget.value)}
            onKeyUp={(event) => {
              if (sliderKey(event.key)) commitSeek(event.currentTarget.value);
            }}
            onPointerCancel={() => {
              seekTrack.current = null;
              setSeek(null);
            }}
          />
          <span
            className="time-remaining"
            aria-label="剩余播放时间"
            title={`总时长 ${mediaTime(track?.durationMs)}`}
          >
            {remaining == null ? "—:—" : `-${mediaTime(remaining)}`}
          </span>
        </div>

        <div className="island-player-controls">
          <div className="island-controls-left">
            <button
              className={
                lyricsOpen
                  ? "island-lyrics-toggle active"
                  : "island-lyrics-toggle"
              }
              aria-label="歌词"
              aria-pressed={lyricsOpen}
              disabled={!track}
              title="展开/收起歌词"
              onClick={() => setLyricsOpen((value) => !value)}
            >
              <SolidIcon name="lyrics" size={17} filled={lyricsOpen} />
            </button>
            {onToggleIslandLyrics && (
              <button
                className={
                  islandLyricsEnabled
                    ? "island-pill-toggle active"
                    : "island-pill-toggle"
                }
                aria-label="岛上歌词"
                aria-pressed={islandLyricsEnabled}
                title={
                  islandLyricsEnabled
                    ? "关闭收起时的岛上歌词"
                    : "收起时在灵动岛显示当前歌词"
                }
                onClick={onToggleIslandLyrics}
              >
                <SolidIcon
                  name="islandLyrics"
                  size={18}
                  filled={islandLyricsEnabled}
                />
              </button>
            )}
          </div>

          <div className="island-controls-center">
            <button
              aria-label="上一首"
              title="上一首"
              disabled={disabled || !track?.canPrevious}
              onClick={() => void media.control("previous")}
            >
              <SolidIcon name="previous" size={19} />
            </button>
            <button
              className="island-player-toggle"
              aria-label={track?.playing ? "暂停" : "播放"}
              title={track?.playing ? "暂停" : "播放"}
              disabled={disabled || !track?.canToggle}
              onClick={() => void media.control("toggle")}
            >
              <SolidIcon name={track?.playing ? "pause" : "play"} size={23} />
            </button>
            <button
              aria-label="下一首"
              title="下一首"
              disabled={disabled || !track?.canNext}
              onClick={() => void media.control("next")}
            >
              <SolidIcon name="next" size={19} />
            </button>
          </div>

          <div
            className="island-controls-right"
            ref={volumeWrapRef}
            onWheel={(event) => {
              if (disabled || media.snapshot?.volumePercent == null) return;
              event.preventDefault();
              const step = event.deltaY < 0 ? 4 : -4;
              const next = Math.max(0, Math.min(100, Math.round(currentVol + step)));
              setVolume(next);
              void media.control("volume", next).finally(() => setVolume(null));
            }}
          >
            <button
              className={`island-volume-toggle${volumeOpen ? " active" : ""}`}
              aria-label="音量"
              title="音量（滚轮可调节）"
              aria-expanded={volumeOpen}
              onClick={() => setVolumeOpen((value) => !value)}
            >
              <SolidIcon
                name={media.snapshot?.muted ? "muted" : "volume"}
                size={18}
              />
            </button>
            {volumeOpen && (
              <div
                className="island-volume-popover"
                role="dialog"
                aria-label="系统音量调节"
              >
                <button
                  aria-label={
                    media.snapshot?.muted ? "取消系统静音" : "系统静音"
                  }
                  title="系统静音"
                  disabled={disabled || media.snapshot?.muted == null}
                  onClick={() =>
                    void media.control("mute", media.snapshot?.muted ? 0 : 1)
                  }
                >
                  <SolidIcon
                    name={media.snapshot?.muted ? "muted" : "volume"}
                    size={15}
                  />
                </button>
                <input
                  aria-label="系统音量"
                  title="系统音量"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={currentVol}
                  style={
                    {
                      "--range-progress": `${currentVol}%`,
                    } as CSSProperties
                  }
                  disabled={disabled || media.snapshot?.volumePercent == null}
                  onChange={(event) => setVolume(Number(event.target.value))}
                  onPointerUp={(event) =>
                    commitVolume(event.currentTarget.value)
                  }
                  onKeyUp={(event) => {
                    if (sliderKey(event.key))
                      commitVolume(event.currentTarget.value);
                  }}
                  onPointerCancel={() => setVolume(null)}
                />
                <span>{Math.round(currentVol)}%</span>
              </div>
            )}
          </div>
        </div>

        {media.error && (
          <p role="status" className="island-status">
            {media.error}
          </p>
        )}
      </div>
      <div className="island-lyrics-host" hidden={!lyricsOpen}>
        <Lyrics
          track={track}
          position={position}
          active={active && lyricsOpen}
          lyrics={lyrics}
          onSeek={
            !disabled && track?.canSeek
              ? (value) => {
                  void media.control(
                    "seek",
                    Math.min(value, track.durationMs ?? value),
                  );
                }
              : undefined
          }
        />
      </div>
    </section>
  );
}
