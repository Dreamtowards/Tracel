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

export type SpectrumOptions = {
  gain?: number;
  smoothing?: number;
  contrast?: number;
};

function fiveBands(raw: number[] | null): number[] | null {
  if (!raw || raw.length !== 8) return null;
  const safe = (v: number) =>
    Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  const s = raw.map((v) => Math.max(0, (safe(v) - 0.1) / 0.9));
  const rawFive = [
    s[0] * 0.8 + s[1] * 0.2,
    s[1] * 0.55 + s[2] * 0.45,
    s[3] * 0.5 + s[4] * 0.5,
    s[5] * 0.55 + s[6] * 0.45,
    s[6] * 0.4 + s[7] * 0.6,
  ];
  return rawFive.map((v, i) => {
    const left = rawFive[i - 1] ?? v;
    const right = rawFive[i + 1] ?? v;
    return Math.min(1, v * 0.84 + (left + right) * 0.08);
  });
}

const BAND_TILT = [0.98, 1.0, 1.02, 1.04, 1.08];

export function useSpectrum(active: boolean, options: SpectrumOptions = {}) {
  const gain = options.gain ?? 100;
  const smoothing = options.smoothing ?? 55;
  const contrast = options.contrast ?? 1.2;
  const [state, setState] = useState<SpectrumState | null>(null);
  const smoothed = useRef([0, 0, 0, 0, 0]);
  const envPeak = useRef(0.5);
  const configRef = useRef({ gain, smoothing, contrast });
  configRef.current = { gain, smoothing, contrast };

  useEffect(() => {
    if (!active || !islandNative) {
      smoothed.current = [0, 0, 0, 0, 0];
      envPeak.current = 0.5;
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
          const cfg = configRef.current;
          const gainScale = Math.max(0.5, Math.min(2, cfg.gain / 100));
          const smoothFrac = Math.max(0, Math.min(0.85, cfg.smoothing / 100));
          const contrastExp = Math.max(0.6, Math.min(2, cfg.contrast));
          const envFloor = Math.max(0.22, Math.min(0.9, 0.48 / gainScale));
          const framePeak = Math.max(...rawBands);
          if (framePeak > envPeak.current) {
            envPeak.current += (framePeak - envPeak.current) * 0.35;
          } else {
            envPeak.current = Math.max(envFloor, envPeak.current * 0.988);
          }
          const attackAlpha = 0.92 - 0.52 * smoothFrac;
          const decayAlpha = 0.52 - 0.42 * smoothFrac;
          smoothed.current = smoothed.current.map((prev, i) => {
            const normalized = Math.min(
              1,
              (rawBands[i] / envPeak.current) * BAND_TILT[i] * gainScale,
            );
            const target = Math.pow(normalized, contrastExp);
            const alpha = target > prev ? attackAlpha : decayAlpha;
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
      envPeak.current = 0.5;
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

export default function Spectrum({
  active,
  gain,
  smoothing,
  contrast,
}: {
  active: boolean;
} & SpectrumOptions) {
  const state = useSpectrum(active, { gain, smoothing, contrast });
  const bands = active ? state?.levels ?? null : null;
  const smoothFrac = Math.max(0, Math.min(0.85, (smoothing ?? 55) / 100));
  const transitionMs = Math.round(55 + smoothFrac * 55);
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
        const height = active ? 3 + 13 * level : 3;
        return (
          <i
            key={i}
            style={{
              height: `${height.toFixed(1)}px`,
              transitionDuration: `${transitionMs}ms`,
            }}
          />
        );
      })}
    </div>
  );
}
