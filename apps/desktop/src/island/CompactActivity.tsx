import Spectrum, { type SpectrumOptions } from "./Spectrum";
import SolidIcon from "./SolidIcon";
import { coverGradient, type MediaSnapshot } from "./mediaModel";
import { Music2 } from "lucide-react";

export default function CompactActivity({
  media,
  artworkUrl,
  onArtworkError,
  lyricLine,
  showIslandLyrics = false,
  spectrum,
  microphone,
  expanded,
  microphoneOpen,
  onMicrophoneToggle,
  stale = false,
}: {
  media: MediaSnapshot | null;
  artworkUrl?: string;
  onArtworkError?: () => void;
  lyricLine?: { index: number; text: string } | null;
  showIslandLyrics?: boolean;
  spectrum?: SpectrumOptions;
  microphone?: { apps: string[]; available: boolean };
  expanded: boolean;
  microphoneOpen: boolean;
  onMicrophoneToggle: () => void;
  stale?: boolean;
}) {
  const track = media?.track;
  const recording = microphone?.available ? microphone.apps : [];
  const showLyric =
    !expanded &&
    !!track &&
    showIslandLyrics &&
    track.playing &&
    !stale &&
    !!lyricLine?.text.trim();
  const [gradStart, gradEnd] = track
    ? coverGradient(track.title || "Tracel")
    : ["#2c2c2e", "#1c1c1e"];

  return (
    <>
      {!expanded && track && (
        <div
          className="island-live-track"
          key={track.key}
          title={`${track.title} · ${track.artist || track.source}`}
        >
          {artworkUrl ? (
            <img src={artworkUrl} alt="" onError={onArtworkError} />
          ) : (
            <span
              className="island-live-art-fallback"
              style={{
                background: `linear-gradient(135deg, ${gradStart}, ${gradEnd})`,
              }}
              aria-hidden="true"
            >
              <Music2 size={13} />
            </span>
          )}
          <div className="island-live-copy">
            {showLyric && lyricLine ? (
              <span key={lyricLine.index} className="island-live-lyric">
                {lyricLine.text}
              </span>
            ) : (
              <div className="island-live-meta">
                <strong>{track.title || "正在播放"}</strong>
                {(stale || track.artist || track.source) && (
                  <span>
                    {stale ? "上次播放 · " : ""}
                    {track.artist || track.source}
                  </span>
                )}
              </div>
            )}
          </div>
          <Spectrum active={track.playing && !stale} {...spectrum} />
        </div>
      )}
      {recording.length > 0 && (
        <button
          className="island-mic-indicator"
          title="麦克风使用情况"
          aria-label="麦克风使用情况"
          aria-expanded={microphoneOpen}
          aria-controls="island-microphone-details"
          onClick={onMicrophoneToggle}
        >
          <SolidIcon name="mic" size={13.5} filled />
        </button>
      )}
    </>
  );
}
