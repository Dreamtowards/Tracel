import Spectrum from "./Spectrum";
import { useArtwork } from "./useArtwork";
import { Mic, Music2 } from "lucide-react";
import type { MediaSnapshot } from "./mediaModel";
export default function CompactActivity({
  media,
  microphone,
  expanded,
  microphoneOpen,
  onMicrophoneToggle,
  stale = false,
}: {
  media: MediaSnapshot | null;
  microphone?: { apps: string[]; available: boolean };
  expanded: boolean;
  microphoneOpen: boolean;
  onMicrophoneToggle: () => void;
  stale?: boolean;
}) {
  const track = media?.track;
  const art = useArtwork(track?.artwork);
  const recording = microphone?.available ? microphone.apps : [];
  return (
    <>
      {!expanded && track && (
        <div
          className="island-live-track"
          key={track.key}
          title={`${track.title} · ${track.artist || track.source}`}
        >
          {art.url ? (
            <img src={art.url} alt="" onError={art.onError} />
          ) : (
            <Music2 size={20} />
          )}
          <div>
            <strong>{track.title || "正在播放"}</strong>
            <span>
              {stale ? "上次播放 · " : ""}
              {track.artist || track.source}
            </span>
          </div>
          <Spectrum active={track.playing && !stale} />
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
          <Mic size={13} />
        </button>
      )}
    </>
  );
}
