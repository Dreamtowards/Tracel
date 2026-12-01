import { useEffect, useState } from "react";
import { Mic, Music2 } from "lucide-react";
import type { MediaSnapshot } from "./mediaModel";
export default function CompactActivity({
  media,
  microphone,
  expanded,
}: {
  media: MediaSnapshot | null;
  microphone?: { apps: string[]; available: boolean };
  expanded: boolean;
}) {
  const track = media?.track;
  const [art, setArt] = useState("");
  useEffect(() => {
    if (!track?.artwork) {
      setArt("");
      return;
    }
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(track.artwork.bytes)], {
        type: track.artwork.mime,
      }),
    );
    setArt(url);
    return () => URL.revokeObjectURL(url);
  }, [track?.artwork]);
  const recording = microphone?.apps ?? [];
  return (
    <>
      {!expanded && track && (
        <div
          className="island-live-track"
          key={track.key}
          title={`${track.title} · ${track.artist || track.source}`}
        >
          {art ? (
            <img src={art} alt="" onError={() => setArt("")} />
          ) : (
            <Music2 size={20} />
          )}
          <div>
            <strong>{track.title || "正在播放"}</strong>
            <span>{track.artist || track.source}</span>
          </div>
          <div
            className={`island-equalizer${track.playing ? " playing" : ""}`}
            aria-label={track.playing ? "正在播放" : "已暂停"}
          >
            <i />
            <i />
            <i />
            <i />
          </div>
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
          {expanded && <span>{recording.join("、")}</span>}
        </div>
      )}
    </>
  );
}
