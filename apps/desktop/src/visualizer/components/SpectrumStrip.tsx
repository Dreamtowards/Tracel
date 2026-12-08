import { useEffect, useRef } from "react";
import {
  AudioSignalEngine,
  HISTORY_ROWS,
  VIS_BAND_COUNT,
  WAVE_HISTORY_SAMPLES,
} from "../audio/AudioSignalEngine";
import type { AudioSourceMode } from "../types";

const BAND_COLORS = ["#f0a6c6", "#d9e4f5", "#98e0cf"];
const BAND_NAMES = ["LOW", "MID", "HIGH"];

function fitCanvas(canvas: HTMLCanvasElement) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
  }
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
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
  const eqRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<HTMLCanvasElement>(null);
  const meterRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let raf = 0;
    let lastDraw = 0;

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || now - lastDraw < 30) return;
      lastDraw = now;

      // 1. Live 24-band EQ bars
      if (eqRef.current) {
        const { ctx, w, h } = fitCanvas(eqRef.current);
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          const step = w / VIS_BAND_COUNT;
          const barW = Math.max(1, step - 1.5);
          for (let i = 0; i < VIS_BAND_COUNT; i++) {
            const val = engine.bands[i];
            const group = i < 6 ? 0 : i < 16 ? 1 : 2;
            const px = i * step;
            ctx.fillStyle = "#1c1f27";
            ctx.fillRect(px, 0, barW, h);
            ctx.fillStyle = BAND_COLORS[group];
            ctx.fillRect(px, h * (1 - val), barW, h * val);
          }
        }
      }

      // 2. Rolling spectral history waterfall
      if (histRef.current) {
        const { ctx, w, h } = fitCanvas(histRef.current);
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          const cw = w / VIS_BAND_COUNT;
          const ch = h / HISTORY_ROWS;
          for (let j = 0; j < HISTORY_ROWS; j++) {
            const row =
              engine.spectrumHistory[(engine.spectrumHead + j) % HISTORY_ROWS];
            for (let i = 0; i < VIS_BAND_COUNT; i++) {
              const v = row[i];
              ctx.fillStyle =
                v > 0.6
                  ? `rgba(240,166,198,${v})`
                  : `rgba(209,222,240,${0.06 + v * 0.9})`;
              ctx.fillRect(
                i * cw,
                j * ch,
                Math.max(1, cw - 1),
                Math.max(1, ch - 1),
              );
            }
          }
        }
      }

      // 3. Low / Mid / High rolling envelope + bar meters
      if (meterRef.current) {
        const { ctx, w, h } = fitCanvas(meterRef.current);
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          const rowH = h / 3;
          const labelW = 34;
          const plotW = Math.max(20, w - labelW - 44);
          ctx.font = "bold 9px ui-monospace, Consolas, monospace";
          ctx.textBaseline = "middle";
          for (let k = 0; k < 3; k++) {
            const yc = rowH * k + rowH / 2;
            ctx.fillStyle = BAND_COLORS[k];
            ctx.fillText(BAND_NAMES[k], 0, yc);

            ctx.strokeStyle = "#222630";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(labelW, yc);
            ctx.lineTo(labelW + plotW, yc);
            ctx.stroke();

            ctx.strokeStyle = BAND_COLORS[k];
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            for (let i = 0; i < WAVE_HISTORY_SAMPLES; i++) {
              const sample =
                engine.levelHistory[
                  (engine.levelHead + i) % WAVE_HISTORY_SAMPLES
                ];
              const px = labelW + (i / (WAVE_HISTORY_SAMPLES - 1)) * plotW;
              const py = yc - sample[k] * rowH * 0.44;
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.stroke();

            const latest =
              engine.levelHistory[
                (engine.levelHead + WAVE_HISTORY_SAMPLES - 1) %
                  WAVE_HISTORY_SAMPLES
              ][k];
            const barX = labelW + plotW + 6;
            const barW = 34;
            ctx.fillStyle = "#1c1f27";
            ctx.fillRect(barX, yc - 3, barW, 6);
            ctx.fillStyle = BAND_COLORS[k];
            ctx.fillRect(barX, yc - 3, barW * latest, 6);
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
    <section className="vis-spectrum-strip" aria-label="实时音频频谱条">
      <div className="vis-strip-card">
        <h4>
          <span>24-BAND SPECTRUM</span>
          <span>45 Hz – 16 kHz</span>
        </h4>
        <canvas ref={eqRef} />
      </div>
      <div className="vis-strip-card">
        <h4>
          <span>SPECTRAL HISTORY</span>
          <span>{statusTag}</span>
        </h4>
        <canvas ref={histRef} />
      </div>
      <div className="vis-strip-card">
        <h4>
          <span>LOW / MID / HIGH</span>
          <span>TRACE</span>
        </h4>
        <canvas ref={meterRef} />
      </div>
    </section>
  );
}
