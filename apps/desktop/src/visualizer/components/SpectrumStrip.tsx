import { useEffect, useRef, useState } from "react";
import {
  AudioSignalEngine,
  VIS_BAND_COUNT,
  WAVE_HISTORY_SAMPLES,
} from "../audio/AudioSignalEngine";
import type { AudioSourceMode } from "../types";

type PaletteId = "thermal" | "ice";

const BAND_COLORS = ["#f06d7a", "#f6b26b", "#98e0cf"];
const BAND_NAMES = ["LOW", "MID", "HIGH"];
const SPEC_BUF_W = 320;
const SPEC_BUF_H = 96;
const SPEC_COL_W = 2;

type ColorStop = readonly [number, number, number, number]; // [pos, r, g, b]

const THERMAL_STOPS: readonly ColorStop[] = [
  [0.0, 7, 6, 10],
  [0.14, 36, 6, 31],
  [0.34, 110, 12, 43],
  [0.56, 200, 30, 36],
  [0.76, 245, 106, 28],
  [0.9, 255, 203, 71],
  [1.0, 255, 246, 214],
];

const ICE_STOPS: readonly ColorStop[] = [
  [0.0, 7, 9, 14],
  [0.24, 18, 40, 72],
  [0.5, 44, 110, 166],
  [0.76, 118, 210, 204],
  [0.92, 224, 240, 255],
  [1.0, 255, 255, 255],
];

function buildLut(stops: readonly ColorStop[]): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 3);
  let s = 0;
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    while (s < stops.length - 2 && t > stops[s + 1][0]) {
      s++;
    }
    const a = stops[s];
    const b = stops[s + 1];
    const span = Math.max(1e-5, b[0] - a[0]);
    const k = Math.max(0, Math.min(1, (t - a[0]) / span));
    lut[i * 3] = Math.round(a[1] + (b[1] - a[1]) * k);
    lut[i * 3 + 1] = Math.round(a[2] + (b[2] - a[2]) * k);
    lut[i * 3 + 2] = Math.round(a[3] + (b[3] - a[3]) * k);
  }
  return lut;
}

const LUTS: Record<PaletteId, Uint8ClampedArray> = {
  thermal: buildLut(THERMAL_STOPS),
  ice: buildLut(ICE_STOPS),
};

function fitCanvas(canvas: HTMLCanvasElement) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  if (
    canvas.width !== Math.round(w * dpr) ||
    canvas.height !== Math.round(h * dpr)
  ) {
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
  }
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function drawBarPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w * 0.45, h * 0.5);
  if (radius <= 0.5 || h < 2) {
    ctx.fillRect(x, y, w, h);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();
}

export default function SpectrumStrip({
  engine,
  mode,
  audible,
}: {
  engine: AudioSignalEngine;
  mode: AudioSourceMode;
  audible: boolean;
}) {
  const [palette, setPalette] = useState<PaletteId>("thermal");
  const paletteRef = useRef<PaletteId>(palette);
  paletteRef.current = palette;

  const eqRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<HTMLCanvasElement>(null);
  const meterRef = useRef<HTMLCanvasElement>(null);
  const telemetryRef = useRef<HTMLSpanElement>(null);

  const peakHoldRef = useRef(new Float32Array(VIS_BAND_COUNT));
  const meterPeakRef = useRef(new Float32Array(3));
  const bufferCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const columnDataRef = useRef<ImageData | null>(null);

  useEffect(() => {
    if (!bufferCanvasRef.current) return;
    const bctx = bufferCanvasRef.current.getContext("2d");
    if (bctx) {
      bctx.fillStyle = "#07060a";
      bctx.fillRect(0, 0, SPEC_BUF_W, SPEC_BUF_H);
    }
  }, [mode]);

  useEffect(() => {
    if (!bufferCanvasRef.current) {
      const buf = document.createElement("canvas");
      buf.width = SPEC_BUF_W;
      buf.height = SPEC_BUF_H;
      const bctx = buf.getContext("2d");
      if (bctx) {
        bctx.fillStyle = "#07060a";
        bctx.fillRect(0, 0, SPEC_BUF_W, SPEC_BUF_H);
        columnDataRef.current = bctx.createImageData(SPEC_COL_W, SPEC_BUF_H);
      }
      bufferCanvasRef.current = buf;
    }

    let raf = 0;
    let lastDraw = 0;
    let lastLabel = "";

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || now - lastDraw < 30) return;
      const dt = lastDraw > 0 ? Math.min(0.1, (now - lastDraw) / 1000) : 0.032;
      lastDraw = now;

      const snap = engine.lastSnapshot;
      const isThermal = paletteRef.current === "thermal";
      const lut = LUTS[paletteRef.current];

      if (telemetryRef.current) {
        const bpmPart = snap.bpm ? `${Math.round(snap.bpm)} BPM` : "-- BPM";
        const dbPart =
          snap.rms > 0.001
            ? `${Math.max(-60, Math.round(20 * Math.log10(snap.rms)))} dB`
            : "-∞ dB";
        const nextLabel = `${bpmPart} · ${dbPart}`;
        if (nextLabel !== lastLabel) {
          lastLabel = nextLabel;
          telemetryRef.current.textContent = nextLabel;
        }
      }

      // 1. Left Card: 24-Band Studio RTA
      if (eqRef.current) {
        const { ctx, w, h } = fitCanvas(eqRef.current);
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          const footerH = 13;
          const plotH = Math.max(20, h - footerH);

          // dB horizontal reference lines (0, -18, -36 dB)
          ctx.font = "600 8px ui-monospace, Consolas, monospace";
          ctx.textBaseline = "middle";
          ctx.textAlign = "right";
          const dbMarks: readonly [number, string][] = [
            [0.06, "0"],
            [0.42, "-18"],
            [0.78, "-36"],
          ];
          const axisW = 22;
          const plotW = Math.max(20, w - axisW - 4);
          for (const [frac, label] of dbMarks) {
            const y = Math.round(plotH * frac) + 0.5;
            ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(axisW, y);
            ctx.lineTo(w, y);
            ctx.stroke();
            ctx.fillStyle = "rgba(180, 180, 190, 0.48)";
            ctx.fillText(label, axisW - 4, y);
          }

          const step = plotW / VIS_BAND_COUNT;
          const barW = Math.max(2, step - 2);
          const peaks = peakHoldRef.current;

          const grad = ctx.createLinearGradient(0, plotH, 0, 0);
          if (isThermal) {
            grad.addColorStop(0, "rgba(155, 24, 52, 0.85)");
            grad.addColorStop(0.55, "rgba(232, 62, 54, 0.92)");
            grad.addColorStop(0.85, "rgba(248, 134, 58, 0.96)");
            grad.addColorStop(1, "rgba(255, 224, 128, 1)");
          } else {
            grad.addColorStop(0, "rgba(44, 110, 166, 0.82)");
            grad.addColorStop(0.65, "rgba(118, 210, 204, 0.92)");
            grad.addColorStop(1, "rgba(236, 246, 255, 1)");
          }

          for (let i = 0; i < VIS_BAND_COUNT; i++) {
            const val = engine.bands[i];
            peaks[i] = Math.max(val, peaks[i] - dt * 0.5);
            const px = axisW + i * step + 1;

            ctx.fillStyle = "rgba(255, 255, 255, 0.03)";
            ctx.fillRect(px, 0, barW, plotH);

            const bh = Math.max(0, plotH * val);
            if (bh > 0.5) {
              ctx.fillStyle = grad;
              drawBarPath(ctx, px, plotH - bh, barW, bh, 2);
            }

            if (peaks[i] > 0.02) {
              const capY = Math.max(0, Math.min(plotH - 2, plotH * (1 - peaks[i])));
              ctx.fillStyle = isThermal ? "#ffe8a3" : "#f4f5f7";
              ctx.fillRect(px, capY, barW, 1.5);
            }
          }

          // Bottom frequency axis ticks
          ctx.textBaseline = "bottom";
          ctx.textAlign = "center";
          ctx.fillStyle = "rgba(180, 180, 190, 0.55)";
          const freqTicks: readonly [number, string][] = [
            [0.06, "60"],
            [0.28, "250"],
            [0.52, "1k"],
            [0.75, "4k"],
            [0.95, "16k"],
          ];
          for (const [t, label] of freqTicks) {
            ctx.fillText(label, axisW + plotW * t, h);
          }
          ctx.textAlign = "left";
        }
      }

      // 2. Center Card: Audition-Style Scrolling Thermal Spectrogram
      if (histRef.current && bufferCanvasRef.current && columnDataRef.current) {
        const buf = bufferCanvasRef.current;
        const bctx = buf.getContext("2d");
        const col = columnDataRef.current;
        if (bctx) {
          bctx.drawImage(buf, -SPEC_COL_W, 0);
          const pixels = col.data;
          for (let y = 0; y < SPEC_BUF_H; y++) {
            // y = 0 (top) -> high freq (VIS_BAND_COUNT - 1), y = H-1 (bottom) -> 45 Hz (0)
            const normY = 1 - y / Math.max(1, SPEC_BUF_H - 1);
            const fIdx = normY * (VIS_BAND_COUNT - 1);
            const i0 = Math.floor(fIdx);
            const i1 = Math.min(VIS_BAND_COUNT - 1, i0 + 1);
            const frac = fIdx - i0;
            const raw = engine.bands[i0] + (engine.bands[i1] - engine.bands[i0]) * frac;
            const shaped = Math.pow(Math.max(0, Math.min(1, raw)), 0.85);
            const lutIdx = Math.min(255, Math.max(0, Math.round(shaped * 255))) * 3;
            const r = lut[lutIdx];
            const g = lut[lutIdx + 1];
            const b = lut[lutIdx + 2];
            for (let x = 0; x < SPEC_COL_W; x++) {
              const p = (y * SPEC_COL_W + x) * 4;
              pixels[p] = r;
              pixels[p + 1] = g;
              pixels[p + 2] = b;
              pixels[p + 3] = 255;
            }
          }
          bctx.putImageData(col, SPEC_BUF_W - SPEC_COL_W, 0);
        }

        const { ctx, w, h } = fitCanvas(histRef.current);
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(buf, 0, 0, w, h);

          // Crisp translucent frequency guide lines & right-edge labels
          ctx.font = "600 8px ui-monospace, Consolas, monospace";
          ctx.textBaseline = "middle";
          ctx.textAlign = "right";
          const guides: readonly [number, string][] = [
            [0.08, "16k"],
            [0.3, "4k"],
            [0.54, "1k"],
            [0.76, "250"],
            [0.93, "60"],
          ];
          for (const [frac, label] of guides) {
            const gy = Math.round(h * frac) + 0.5;
            ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.lineTo(w - 26, gy);
            ctx.stroke();

            ctx.fillStyle = "rgba(244, 245, 247, 0.62)";
            ctx.fillText(label, w - 4, gy);
          }
          ctx.textAlign = "left";
        }
      }

      // 3. Right Card: Tri-Band Dynamics & Segmented LED Metering
      if (meterRef.current) {
        const { ctx, w, h } = fitCanvas(meterRef.current);
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          const rowH = h / 3;
          const labelW = 32;
          const meterW = Math.min(72, Math.max(44, w * 0.34));
          const plotW = Math.max(20, w - labelW - meterW - 10);
          const meterPeaks = meterPeakRef.current;

          ctx.font = "bold 9px ui-monospace, Consolas, monospace";
          ctx.textBaseline = "middle";

          for (let k = 0; k < 3; k++) {
            const yc = rowH * k + rowH / 2;
            const color = isThermal && k === 0 ? "#ef4444" : BAND_COLORS[k];
            ctx.fillStyle = color;
            ctx.fillText(BAND_NAMES[k], 0, yc);

            // Baseline
            ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(labelW, yc);
            ctx.lineTo(labelW + plotW, yc);
            ctx.stroke();

            // Filled dynamics curve
            const baseY = rowH * (k + 1) - 4;
            ctx.beginPath();
            for (let i = 0; i < WAVE_HISTORY_SAMPLES; i++) {
              const sample =
                engine.levelHistory[
                  (engine.levelHead + i) % WAVE_HISTORY_SAMPLES
                ];
              const px = labelW + (i / (WAVE_HISTORY_SAMPLES - 1)) * plotW;
              const py = baseY - sample[k] * (rowH - 8);
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.25;
            ctx.stroke();

            ctx.lineTo(labelW + plotW, baseY);
            ctx.lineTo(labelW, baseY);
            ctx.closePath();
            const fillGrad = ctx.createLinearGradient(0, rowH * k, 0, baseY);
            fillGrad.addColorStop(
              0,
              k === 0
                ? "rgba(239, 68, 68, 0.28)"
                : k === 1
                  ? "rgba(246, 178, 107, 0.24)"
                  : "rgba(152, 224, 207, 0.24)",
            );
            fillGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
            ctx.fillStyle = fillGrad;
            ctx.fill();

            // Segmented LED meter + peak marker
            const latest =
              engine.levelHistory[
                (engine.levelHead + WAVE_HISTORY_SAMPLES - 1) %
                  WAVE_HISTORY_SAMPLES
              ][k];
            meterPeaks[k] = Math.max(latest, meterPeaks[k] - dt * 0.45);
            const segs = 12;
            const barX = labelW + plotW + 8;
            const segStep = meterW / segs;
            const segW = Math.max(2, segStep - 1.5);
            const lit = Math.round(latest * segs);
            const peakIdx = Math.min(
              segs - 1,
              Math.floor(meterPeaks[k] * segs),
            );
            for (let s = 0; s < segs; s++) {
              const sx = barX + s * segStep;
              const activeSeg = s < lit;
              const isPeak = meterPeaks[k] > 0.03 && s === peakIdx;
              ctx.fillStyle = activeSeg
                ? s >= segs - 2
                  ? "#f87171"
                  : color
                : isPeak
                  ? "rgba(244, 245, 247, 0.75)"
                  : "rgba(255, 255, 255, 0.06)";
              ctx.fillRect(sx, yc - 4, segW, 8);
            }
          }
        }
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  const statusTag =
    mode === "demo" ? "演示节拍" : audible ? "WASAPI 实时" : "系统静音";

  return (
    <section className="vis-spectrum-strip" aria-label="实时音频频谱分析">
      <div className="vis-strip-card">
        <h4>
          <span>24-BAND RTA</span>
          <span>45 Hz – 16 kHz</span>
        </h4>
        <canvas ref={eqRef} />
      </div>
      <div className="vis-strip-card">
        <h4>
          <span>AUDITION SPECTROGRAM · {statusTag}</span>
          <span className="vis-strip-actions">
            <button
              type="button"
              className={`vis-strip-toggle${palette === "thermal" ? " is-active" : ""}`}
              onClick={() => setPalette("thermal")}
            >
              热力红
            </button>
            <button
              type="button"
              className={`vis-strip-toggle${palette === "ice" ? " is-active" : ""}`}
              onClick={() => setPalette("ice")}
            >
              冷调
            </button>
          </span>
        </h4>
        <canvas ref={histRef} />
      </div>
      <div className="vis-strip-card">
        <h4>
          <span>TRI-BAND DYNAMICS</span>
          <span ref={telemetryRef}>-- BPM · -∞ dB</span>
        </h4>
        <canvas ref={meterRef} />
      </div>
    </section>
  );
}
