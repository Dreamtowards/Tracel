"use client";

import { useState } from "react";
import s from "../home.module.css";
import {
  ISLAND_COMPACT_VARIANTS,
  ISLAND_LEFT_PANELS,
  ISLAND_RIGHT_PANELS,
  type IslandCompactVariant,
  type IslandPanelShot,
} from "./homeData";
import { ScreenshotFrame } from "./LightboxProvider";

function PanelFigure({ item }: { item: IslandPanelShot }) {
  return (
    <figure className={s.islandFigure}>
      <ScreenshotFrame shot={item.shot} className={s.floatingShot} />
      <figcaption className={s.islandFigureCaption}>
        <strong>{item.label}</strong>
        <span>{item.hint}</span>
      </figcaption>
    </figure>
  );
}

export function IslandGallery() {
  const [activeTone, setActiveTone] = useState<IslandCompactVariant["tone"]>("glass");

  return (
    <div className={s.islandSection}>
      {/* Top 2-column split: copy on the left, 3 borderless floating capsules on the right */}
      <div className={s.islandTopSplit}>
        <div className={s.islandIntro}>
          <h2 id="island-title">灵动岛</h2>
          <p className={s.islandLead}>
            平时收起在屏幕顶部，扫一眼就能看到歌名、系统负载和 AI 额度；展开后可以直接切歌看歌词、查进程占用，也能开专注计时。
          </p>
          <p className={s.islandHint}>悬停胶囊切换背景光晕，点击任意截图放大预览。</p>
        </div>

        <div className={s.capsuleStage} data-tone={activeTone}>
          <div className={s.capsuleGlow} aria-hidden="true" />
          <div className={s.capsuleStack}>
            {ISLAND_COMPACT_VARIANTS.map((variant) => (
              <div
                key={variant.id}
                className={s.capsuleRow}
                onMouseEnter={() => setActiveTone(variant.tone)}
                onFocusCapture={() => setActiveTone(variant.tone)}
              >
                <div className={s.capsuleLabel}>
                  <span className={s.toneDot} data-tone={variant.tone} aria-hidden="true" />
                  <span>{variant.label}</span>
                </div>
                <ScreenshotFrame shot={variant.shot} className={s.capsuleShot} />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom 2-column borderless gallery (left music, right telemetry) */}
      <div className={s.islandColumns}>
        <div className={s.islandCol}>
          {ISLAND_LEFT_PANELS.map((item) => (
            <PanelFigure key={item.id} item={item} />
          ))}
        </div>
        <div className={s.islandCol}>
          {ISLAND_RIGHT_PANELS.map((item) => (
            <PanelFigure key={item.id} item={item} />
          ))}
        </div>
      </div>
    </div>
  );
}
