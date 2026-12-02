import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { islandNative } from "./useIsland";

type Frame = {
  capturedAtMs: number;
  bands: number[] | null;
  error: string | null;
};

type SpectrumState = {
  frame: Frame;
  levels: number[] | null;
};

function fiveBands(raw: number[] | null): number[] | null {
  if (!raw || raw.length !== 8) return null;
  const safe = (v: number) =>
    Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  const s = raw.map((v) => Math.max(0, (safe(v) - 0.08) / 0.92));
  return [
    s[0],
    Math.max(s[1], s[2] * 0.92),
    Math.max(s[3], s[4]),
    Math.max(s[5], s[6]),
    Math.max(s[6] * 0.6, s[7]),
  ];
}

const BAND_TILT = [0.96, 1.0, 1.04, 1.08, 1.16];

export function useSpectrum(active: boolean) {
  const [state, setState] = useState<SpectrumState | null>(null);
  const smoothed = useRef([0, 0, 0, 0, 0]);
  const envPeak = useRef(0.28);
  useEffect(() => {
    if (!active || !islandNative) {
      smoothed.current = [0, 0, 0, 0, 0];
      envPeak.current = 0.28;
      setState(null);
      return;
    }
    let alive = true,
      epoch = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (expected: number) => {
      try {
        const next = await invoke<Frame>("output_spectrum");
        if (!alive || expected !== epoch) return;
        const age = Date.now() - next.capturedAtMs;
        const rawBands = age >= 0 && age < 500 ? fiveBands(next.bands) : null;
        if (rawBands) {
          const framePeak = Math.max(...rawBands);
          if (framePeak > envPeak.current) {
            envPeak.current += (framePeak - envPeak.current) * 0.45;
          } else {
            envPeak.current = Math.max(0.26, envPeak.current * 0.985);
          }
          smoothed.current = smoothed.current.map((prev, i) => {
            const normalized = Math.min(
              1,
              (rawBands[i] / envPeak.current) * BAND_TILT[i],
            );
            const target = Math.pow(normalized, 1.15);
            const alpha = target > prev ? 0.82 : 0.38;
            const blended = prev + (target - prev) * alpha;
            return blended < 0.01 ? 0 : blended;
          });
          setState({ frame: next, levels: [...smoothed.current] });
        } else {
          smoothed.current = [0, 0, 0, 0, 0];
          setState({ frame: next, levels: null });
        }
      } catch {
        if (alive && expected === epoch) {
          smoothed.current = [0, 0, 0, 0, 0];
          setState(null);
        }
      }
      if (alive && expected === epoch && !document.hidden)
        timer = setTimeout(() => void poll(expected), 66);
    };
    const visibility = () => {
      epoch++;
      clearTimeout(timer);
      smoothed.current = [0, 0, 0, 0, 0];
      envPeak.current = 0.28;
      setState(null);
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
  return state;
}

export default function Spectrum({ active }: { active: boolean }) {
  const state = useSpectrum(active);
  const bands = active ? state?.levels ?? null : null;
  return (
    <div
      className="island-spectrum"
      role="img"
      aria-label={bands ? "系统输出实时频谱" : "系统输出频谱不可用"}
      title={
        bands
          ? "系统输出实时频谱 · 50 Hz–16 kHz"
          : state?.frame?.error || "系统输出频谱不可用"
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
