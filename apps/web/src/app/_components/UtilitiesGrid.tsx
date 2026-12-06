"use client";

import { AudioLines, FileSearch, Moon, RefreshCw, Terminal } from "lucide-react";
import s from "../home.module.css";
import { UTILITIES, type UtilityItem } from "./homeData";

const utilityIcons: Record<UtilityItem["id"], typeof FileSearch> = {
  lock: FileSearch,
  update: RefreshCw,
  audio: AudioLines,
  awake: Moon,
  dev: Terminal,
};

export function UtilitiesGrid() {
  const handlePointerMove = (e: React.PointerEvent<HTMLLIElement>) => {
    if (e.pointerType !== "mouse") return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--x", `${(e.clientX - rect.left).toFixed(1)}px`);
    el.style.setProperty("--y", `${(e.clientY - rect.top).toFixed(1)}px`);
  };

  return (
    <ul className={s.utilitiesGrid}>
      {UTILITIES.map((item) => {
        const Icon = utilityIcons[item.id];
        return (
          <li
            key={item.id}
            className={s.utilityCard}
            onPointerMove={handlePointerMove}
          >
            <span className={s.utilityIconWrap} aria-hidden="true">
              <Icon size={17} />
            </span>
            <div>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
