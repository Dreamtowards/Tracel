import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import Island from "./Island";
import {
  islandNative,
  useIslandPreferences,
  useIslandSnapshot,
} from "./useIsland";
import "./island.css";

function IslandWindow() {
  const { preferences } = useIslandPreferences();
  const { snapshot, error } = useIslandSnapshot();
  const frame = useRef<HTMLElement>(null);
  const [windowError, setWindowError] = useState("");
  useEffect(() => {
    if (!islandNative) return;
    void invoke("island_dock", { dock: preferences.dock }).catch(() =>
      setWindowError("无法调整停靠位置"),
    );
  }, [preferences.dock]);
  useEffect(() => {
    if (!islandNative || !frame.current) return;
    let active = true;
    let pending = false;
    let dirty = false;
    let raf = 0;
    const update = async () => {
      if (!active || !frame.current) return;
      if (pending) {
        dirty = true;
        return;
      }
      pending = true;
      const bounds = frame.current.getBoundingClientRect();
      const radius = parseFloat(
        getComputedStyle(frame.current).borderTopLeftRadius,
      );
      try {
        await invoke("island_hit_region", {
          rect: {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            radius: Math.min(radius, bounds.height / 2),
          },
        });
        if (active) setWindowError("");
      } catch {
        if (active) setWindowError("窗口交互区域更新失败，请重新开启灵动岛");
      } finally {
        pending = false;
        if (active && dirty) {
          dirty = false;
          raf = requestAnimationFrame(() => void update());
        }
      }
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => void update());
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(frame.current);
    window.addEventListener("resize", schedule);
    schedule();
    // Hidden WebViews can suspend animation frames. Bootstrap the hit region without waiting on one.
    const fallback = setTimeout(() => void update(), 100);
    return () => {
      active = false;
      clearTimeout(fallback);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(raf);
    };
  }, [preferences.dock]);
  return (
    <div className={`island-viewport dock-${preferences.dock}`}>
      <Island
        frameRef={frame}
        preferences={preferences}
        snapshot={snapshot}
        error={windowError || error}
        preview={!islandNative}
        onOpenMain={(page) => {
          if (islandNative)
            void invoke("island_open_main", { page }).catch(() =>
              setWindowError("无法打开主窗口"),
            );
        }}
        onClose={
          islandNative
            ? () => {
                void invoke("island_close").catch(() =>
                  setWindowError("无法关闭灵动岛"),
                );
              }
            : undefined
        }
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <IslandWindow />
  </StrictMode>,
);
