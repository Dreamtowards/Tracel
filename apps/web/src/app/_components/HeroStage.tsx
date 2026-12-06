"use client";

import { useEffect, useRef } from "react";
import { SquareActivity } from "lucide-react";
import s from "../home.module.css";
import { SCREENSHOTS } from "./homeData";
import { ScreenshotFrame } from "./LightboxProvider";

export function HeroStage() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      stage.style.setProperty("--tilt", "0");
      return;
    }

    let rafId = 0;
    const syncTilt = () => {
      rafId = 0;
      const progress = Math.min(1, Math.max(0, window.scrollY / 260));
      const tilt = 1 - progress;
      stage.style.setProperty("--tilt", tilt.toFixed(4));
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = requestAnimationFrame(syncTilt);
      }
    };

    syncTilt();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse") return;
    const el = frameRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    el.style.setProperty("--mx", `${x.toFixed(1)}%`);
    el.style.setProperty("--my", `${y.toFixed(1)}%`);
  };

  return (
    <div ref={stageRef} className={s.heroStage}>
      <figure
        ref={frameRef}
        className={s.heroFrame}
        onPointerMove={handlePointerMove}
      >
        <div className={s.heroSpecular} aria-hidden="true" />
        <figcaption className={s.heroFrameCaption}>
          <span className={s.heroFrameTitle}>
            <SquareActivity size={15} aria-hidden="true" />
            <span>Trace Your Activity</span>
          </span>
          <span className={s.heroFrameTags}>
            应用活动 · 硬件曲线 · 范围统计
          </span>
        </figcaption>
        <ScreenshotFrame shot={SCREENSHOTS.activity} priority className={s.heroShot} />
      </figure>
    </div>
  );
}
