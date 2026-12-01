import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { islandNative } from "./useIsland";
type Frame = {
  capturedAtMs: number;
  bands: number[] | null;
  error: string | null;
};
export function useSpectrum(active: boolean) {
  const [frame, setFrame] = useState<Frame | null>(null);
  useEffect(() => {
    if (!active || !islandNative) {
      setFrame(null);
      return;
    }
    let alive = true,
      epoch = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (expected: number) => {
      try {
        const next = await invoke<Frame>("output_spectrum");
        if (!alive || expected !== epoch) return;
        setFrame(next);
      } catch {
        if (alive && expected === epoch) setFrame(null);
      }
      if (alive && expected === epoch && !document.hidden)
        timer = setTimeout(() => void poll(expected), 66);
    };
    const visibility = () => {
      epoch++;
      clearTimeout(timer);
      setFrame(null);
      if (!document.hidden) void poll(epoch);
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      alive = false;
      epoch++;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [active]);
  return frame;
}
export default function Spectrum({
  frame,
  active,
}: {
  frame: Frame | null;
  active: boolean;
}) {
  const age = frame ? Date.now() - frame.capturedAtMs : Infinity;
  const fresh = active && frame && age >= 0 && age < 500;
  const bands = fresh && frame.bands?.length === 8 ? frame.bands : null;
  return (
    <div
      className="island-spectrum"
      role="img"
      aria-label={bands ? "系统输出实时频谱" : "系统输出频谱不可用"}
      title={
        bands
          ? "系统输出实时频谱 · 50 Hz–16 kHz"
          : frame?.error || "系统输出频谱不可用"
      }
      data-available={!!bands}
    >
      {Array.from({ length: 8 }, (_, i) => (
        <i
          key={i}
          style={{
            height: `${2 + 18 * Math.max(0, Math.min(1, Number.isFinite(bands?.[i]) ? bands![i] : 0))}px`,
          }}
        />
      ))}
    </div>
  );
}
