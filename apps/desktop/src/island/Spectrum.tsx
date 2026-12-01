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

function fiveBands(raw: number[] | null): number[] | null {
  if (!raw || raw.length !== 8) return null;
  const safe = (v: number) =>
    Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  return [
    safe(raw[0]),
    (safe(raw[1]) + safe(raw[2])) * 0.5,
    (safe(raw[3]) + safe(raw[4])) * 0.5,
    (safe(raw[5]) + safe(raw[6])) * 0.5,
    safe(raw[7]),
  ];
}

export default function Spectrum({ active }: { active: boolean }) {
  const frame = useSpectrum(active);
  const age = frame ? Date.now() - frame.capturedAtMs : Infinity;
  const fresh = active && frame && age >= 0 && age < 500;
  const bands = fresh ? fiveBands(frame.bands) : null;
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
      {Array.from({ length: 5 }, (_, i) => {
        const level = bands ? bands[i] : 0;
        const height = active ? 3 + 14 * level : 3;
        return <i key={i} style={{ height: `${height.toFixed(1)}px` }} />;
      })}
    </div>
  );
}
