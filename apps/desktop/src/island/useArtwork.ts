import { useEffect, useState } from "react";
import type { MediaTrack } from "./mediaModel";

export function useArtwork(artwork: MediaTrack["artwork"] | undefined) {
  const [image, setImage] = useState<{
    source: typeof artwork;
    url: string;
  } | null>(null);
  const [failed, setFailed] = useState<typeof artwork>();
  useEffect(() => {
    if (!artwork) {
      setImage(null);
      return;
    }
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(artwork.bytes)], { type: artwork.mime }),
    );
    setImage({ source: artwork, url });
    return () => URL.revokeObjectURL(url);
  }, [artwork]);
  return {
    url:
      image && image.source === artwork && artwork !== failed ? image.url : "",
    onError: () => setFailed(artwork),
  };
}
