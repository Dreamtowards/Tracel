import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useArtwork } from "./useArtwork";
import Lyrics from "./LyricsPanel";
import SolidIcon from "./SolidIcon";
import { ListMusic } from "lucide-react";
import { islandNative } from "./useIsland";
import { useMedia } from "./useMedia";
import { mediaPosition, mediaTime } from "./mediaModel";

export default function MediaPage({
  active,
  media,
}: {
  active: boolean;
  media: ReturnType<typeof useMedia>;
}) {
  const track = media.snapshot?.track;
  const [now, setNow] = useState(Date.now);
  const artwork = useArtwork(track?.artwork);
  const seekTrack = useRef<string | null>(null);
  const [seek, setSeek] = useState<number | null>(null);
  const [volume, setVolume] = useState<number | null>(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  useEffect(() => {
    if (!active) setVolumeOpen(false);
  }, [active]);
  useEffect(() => {
    if (!active || !track?.playing || media.stale) return;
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
  return (
    <section
      aria-label="音乐播放器"
      className={`island-player${lyricsOpen ? " with-lyrics" : ""}`}
    >
      <div className="island-player-main">
        <div className="island-player-track">
          <div className="island-player-art">
            {artwork.url ? (
              <img src={artwork.url} alt="" onError={artwork.onError} />
            ) : (
              <SolidIcon name="music" size={26} />
            )}
          </div>
          <div className="island-player-metadata">
            <strong title={track?.title}>{track?.title || "暂无音乐"}</strong>
            <span>
              {media.stale && track ? "上次播放 · " : ""}
              {track?.artist || track?.source || ""}
            </span>
          </div>
        </div>
        <div className="island-player-progress">
          <span aria-label="已播放时间">{mediaTime(position)}</span>
          <input
            aria-label="播放进度"
            type="range"
            min="0"
            max={track?.durationMs ?? 1}
            step="1000"
            value={position ?? 0}
            style={
              {
                "--range-progress": `${track?.durationMs ? Math.min(100, (100 * (position ?? 0)) / track.durationMs) : 0}%`,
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
            aria-label="剩余播放时间"
            title={`总时长 ${mediaTime(track?.durationMs)}`}
          >
            {remaining == null ? "—:—" : `-${mediaTime(remaining)}`}
          </span>
        </div>
        <div className="island-player-controls">
          <button
            className={`island-volume-toggle${volumeOpen ? " active" : ""}`}
            aria-label="音量"
            title="音量"
            aria-expanded={volumeOpen}
            onClick={() => setVolumeOpen((value) => !value)}
          >
            <SolidIcon
              name={media.snapshot?.muted ? "muted" : "volume"}
              size={19}
            />
          </button>
          <button
            aria-label="上一首"
            title="上一首"
            disabled={disabled || !track?.canPrevious}
            onClick={() => void media.control("previous")}
          >
            <SolidIcon name="previous" size={21} />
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
            <SolidIcon name="next" size={21} />
          </button>
          <button
            className={
              lyricsOpen
                ? "island-lyrics-toggle active"
                : "island-lyrics-toggle"
            }
            aria-label="歌词"
            aria-pressed={lyricsOpen}
            disabled={!track}
            title="歌词"
            onClick={() => setLyricsOpen((value) => !value)}
          >
            <ListMusic size={18} />
          </button>
        </div>
        {volumeOpen && (
          <div className="island-player-volume">
            <button
              aria-label={media.snapshot?.muted ? "取消系统静音" : "系统静音"}
              title="系统音量"
              disabled={disabled || media.snapshot?.muted == null}
              onClick={() =>
                void media.control("mute", media.snapshot?.muted ? 0 : 1)
              }
            >
              <SolidIcon
                name={media.snapshot?.muted ? "muted" : "volume"}
                size={17}
              />
            </button>
            <input
              aria-label="系统音量"
              title="系统音量"
              type="range"
              min="0"
              max="100"
              step="1"
              value={volume ?? media.snapshot?.volumePercent ?? 0}
              style={
                {
                  "--range-progress": `${volume ?? media.snapshot?.volumePercent ?? 0}%`,
                } as CSSProperties
              }
              disabled={disabled || media.snapshot?.volumePercent == null}
              onChange={(event) => setVolume(Number(event.target.value))}
              onPointerUp={(event) => commitVolume(event.currentTarget.value)}
              onKeyUp={(event) => {
                if (sliderKey(event.key))
                  commitVolume(event.currentTarget.value);
              }}
              onPointerCancel={() => setVolume(null)}
            />
          </div>
        )}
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
