import Spectrum from "./Spectrum";
import { useArtwork } from "./useArtwork";
import { Mic, Music2 } from "lucide-react";
import type { MediaSnapshot } from "./mediaModel";
export default function CompactActivity({
  media,
  microphone,
  expanded,
  recordingLabel = false,
  stale = false,
}: {
  media: MediaSnapshot | null;
  microphone?: { apps: string[]; available: boolean };
  expanded: boolean;
  recordingLabel?: boolean;
  stale?: boolean;
}) {
  const track = media?.track;
  const art = useArtwork(track?.artwork);
  const recording = microphone?.apps ?? [];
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
        <div
          className="island-mic-indicator"
          title={`正在使用麦克风：${recording.join("、")}`}
          role="status"
          aria-label={`正在使用麦克风：${recording.join("、")}`}
        >
          <Mic size={13} />
          {recordingLabel && !expanded && (
            <span className="island-recording-label">
              {recording.join("、")}
            </span>
          )}
        </div>
      )}
    </>
  );
}
