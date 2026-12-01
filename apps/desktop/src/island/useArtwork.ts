import { useEffect, useState } from "react";
import type { MediaTrack } from "./mediaModel";

function extractAccent(img: HTMLImageElement): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 16, 16);
    const { data } = ctx.getImageData(0, 0, 16, 16);
    let rSum = 0,
      gSum = 0,
      bSum = 0,
      weightSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2],
        a = data[i + 3];
      if (a < 128) continue;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max < 24 || min > 238) continue;
      const sat = max > 0 ? (max - min) / max : 0;
      const w = 0.35 + sat * 1.65;
      rSum += r * w;
      gSum += g * w;
      bSum += b * w;
      weightSum += w;
    }
    if (weightSum <= 0) return null;
    let r = rSum / weightSum;
    let g = gSum / weightSum;
    let b = bSum / weightSum;
    // Lift very dark averages so ambient glow remains perceptible on dark glass.
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luma < 96 && luma > 1) {
      const boost = Math.min(2.2, 108 / luma);
      r = Math.min(235, r * boost);
      g = Math.min(235, g * boost);
      b = Math.min(235, b * boost);
    }
    return `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`;
  } catch {
    return null;
  }
}

export function useArtwork(artwork: MediaTrack["artwork"] | undefined) {
  const [image, setImage] = useState<{
    source: typeof artwork;
    url: string;
  } | null>(null);
  const [accent, setAccent] = useState<{
    source: typeof artwork;
    rgb: string | null;
  } | null>(null);
  const [failed, setFailed] = useState<typeof artwork>();

  useEffect(() => {
    if (!artwork) {
      setImage(null);
      setAccent(null);
      return;
    }
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(artwork.bytes)], { type: artwork.mime }),
    );
    setImage({ source: artwork, url });

    let cancelled = false;
    const probe = new Image();
    probe.onload = () => {
      if (cancelled) return;
      setAccent({ source: artwork, rgb: extractAccent(probe) });
    };
    probe.src = url;

    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [artwork]);

  const activeUrl =
    image && image.source === artwork && artwork !== failed ? image.url : "";
  return {
    url: activeUrl,
    accent:
      activeUrl && accent && accent.source === artwork ? accent.rgb : null,
    onError: () => setFailed(artwork),
  };
}
