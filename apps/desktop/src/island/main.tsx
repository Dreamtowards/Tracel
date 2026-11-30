import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import Island from "./Island";
import {
  islandNative,
  useIslandPreferences,
  useIslandSnapshot,
} from "./useIsland";
import type { ResizeEdge } from "./model";
import { notchOutline, type Attachment } from "./shape";
import "./island.css";

function IslandWindow() {
  const {
    preferences,
    change,
    error: preferenceError,
  } = useIslandPreferences();
  const appliedSize = useRef({
    width: preferences.width,
    height: preferences.height,
  });
  const { snapshot, error } = useIslandSnapshot();
  const frame = useRef<HTMLElement>(null);
  const [windowError, setWindowError] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const attached = useRef<Attachment | null>(null);
  const surfaceReady = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (!islandNative) return;
    surfaceReady.current = invoke("island_surface", {
      theme: preferences.theme,
    }).catch(() => setWindowError("无法更新窗口背景"));
  }, [preferences.theme]);
  useEffect(() => {
    if (!islandNative) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const unlisteners: (() => void)[] = [];
    const keep = (unlisten: () => void) => {
      if (active) unlisteners.push(unlisten);
      else unlisten();
    };
    const snap = async () => {
      if (!active || !frame.current) return;
      const b = frame.current.getBoundingClientRect();
      const radius = parseFloat(
        getComputedStyle(frame.current).borderTopLeftRadius,
      );
      try {
        const done = await invoke<boolean>("island_snap", {
          rect: { x: b.x, y: b.y, width: b.width, height: b.height, radius },
        });
        if (active && !done) timer = setTimeout(() => void snap(), 160);
      } catch {
        if (active) setWindowError("无法吸附到屏幕边缘");
      }
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void snap(), 180);
    };
    void listen<Attachment | null>("island:attachment", (event) => {
      attached.current = event.payload;
      setAttachment(event.payload);
    }).then(keep);
    void getCurrentWindow().onMoved(schedule).then(keep);
    void getCurrentWindow()
      .onScaleChanged(() => {
        window.dispatchEvent(new Event("resize"));
        schedule();
      })
      .then(keep);
    schedule();
    return () => {
      active = false;
      clearTimeout(timer);
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, []);
  useEffect(() => {
    if (
      !islandNative ||
      (appliedSize.current.width === preferences.width &&
        appliedSize.current.height === preferences.height)
    )
      return;
    appliedSize.current = {
      width: preferences.width,
      height: preferences.height,
    };
    void invoke("island_resize", { ...appliedSize.current, edge: "se" }).catch(
      () => setWindowError("无法调整窗口大小"),
    );
  }, [preferences.width, preferences.height]);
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
        await surfaceReady.current;
        await invoke("island_hit_region", {
          rect: {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            radius: Math.min(radius, bounds.height / 2),
          },
          outline: attached.current
            ? notchOutline(bounds.width, bounds.height, attached.current)
            : null,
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
  }, [preferences.dock, attachment]);
  return (
    <div className={`island-viewport dock-${preferences.dock}`}>
      <Island
        frameRef={frame}
        attachment={attachment}
        preferences={preferences}
        snapshot={snapshot}
        error={windowError || preferenceError || error}
        preview={!islandNative}
        onDrag={
          islandNative
            ? () => {
                attached.current = null;
                setAttachment(null);
                void invoke("island_drag").catch(() =>
                  setWindowError("无法移动灵动岛"),
                );
              }
            : undefined
        }
        onResize={
          islandNative
            ? async (size, edge: ResizeEdge) => {
                appliedSize.current = size;
                await invoke("island_resize", { ...size, edge });
              }
            : undefined
        }
        onSizeChange={(size) => {
          appliedSize.current = size;
          change({ ...preferences, ...size });
        }}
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
