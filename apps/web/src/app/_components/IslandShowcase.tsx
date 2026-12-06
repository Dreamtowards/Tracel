"use client";

import { useState } from "react";
import { Activity, Disc3, Gauge, Music2 } from "lucide-react";
import s from "../home.module.css";
import {
  ISLAND_COMPACT_VARIANTS,
  ISLAND_EXPANDED_PANELS,
  type IslandExpandedPanel,
} from "./homeData";
import { ScreenshotFrame } from "./LightboxProvider";

const panelIcons: Record<IslandExpandedPanel["id"], typeof Music2> = {
  "music-glass": Music2,
  "music-dark": Disc3,
  quota: Gauge,
  status: Activity,
};

export function IslandShowcase() {
  const [compactIndex, setCompactIndex] = useState(0);
  const [expandedIndex, setExpandedIndex] = useState(0);

  const activeCompact = ISLAND_COMPACT_VARIANTS[compactIndex];
  const activeExpanded = ISLAND_EXPANDED_PANELS[expandedIndex];

  return (
    <div className={s.islandShowcase}>
      {/* Tier 1: Compact desktop-top capsule switcher */}
      <div className={s.islandTier}>
        <div className={s.islandTierHead}>
          <div className={s.islandTierLabel}>
            <span className={s.monoBadge}>COMPACT</span>
            <span>收起态 · 屏幕顶部悬浮</span>
          </div>
          <div className={s.segmented} role="tablist" aria-label="灵动岛收起材质">
            {ISLAND_COMPACT_VARIANTS.map((variant, idx) => {
              const selected = idx === compactIndex;
              return (
                <button
                  key={variant.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={selected ? `${s.segmentBtn} ${s.segmentBtnActive}` : s.segmentBtn}
                  onClick={() => setCompactIndex(idx)}
                >
                  <span className={s.toneDot} data-tone={variant.tone} aria-hidden="true" />
                  <span>{variant.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={s.islandCompactStage} data-tone={activeCompact.tone}>
          <div className={s.islandCompactFrame} key={activeCompact.id}>
            <ScreenshotFrame shot={activeCompact.shot} className={s.islandCompactShot} />
          </div>
          <p className={s.islandStageCaption}>{activeCompact.caption}</p>
        </div>
      </div>

      {/* Tier 2: Expanded interactive panels */}
      <div className={s.islandTier}>
        <div className={s.islandTierHead}>
          <div className={s.islandTierLabel}>
            <span className={s.monoBadge}>EXPANDED</span>
            <span>展开态 · 音乐、AI 额度与系统资源</span>
          </div>
          <div className={s.segmented} role="tablist" aria-label="灵动岛展开面板">
            {ISLAND_EXPANDED_PANELS.map((panel, idx) => {
              const Icon = panelIcons[panel.id];
              const selected = idx === expandedIndex;
              return (
                <button
                  key={panel.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={selected ? `${s.segmentBtn} ${s.segmentBtnActive}` : s.segmentBtn}
                  onClick={() => setExpandedIndex(idx)}
                >
                  <Icon size={14} aria-hidden="true" />
                  <span>{panel.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={s.islandExpandedStage}>
          <div className={s.islandExpandedFrame} key={activeExpanded.id}>
            <ScreenshotFrame shot={activeExpanded.shot} className={s.islandExpandedShot} />
          </div>
          <div className={s.islandPanelMeta}>
            <h4>{activeExpanded.title}</h4>
            <p>{activeExpanded.description}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
