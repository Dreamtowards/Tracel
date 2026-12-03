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
  const islandScale = preferences.scale / 100;
  const visualWidth = Math.round(preferences.width * islandScale);
  const appliedSize = useRef({
    width: visualWidth,
    height: Math.round(320 * islandScale),
  });
  const { snapshot, error } = useIslandSnapshot();
  const frame = useRef<HTMLElement>(null);
  const [windowError, setWindowError] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [dragging, setDragging] = useState(false);
  const [locateSignal, setLocateSignal] = useState(0);
  const startSnap = useRef<() => void>(() => {});
  const attached = useRef<Attachment | null>(null);
  const surfaceReady = useRef<Promise<unknown>>(Promise.resolve());
  const appliedDock = useRef(preferences.dock);
  useEffect(() => {
    if (!islandNative) return;
    let active = true;
    void invoke("island_environment", {
      avoidFullscreen: preferences.avoidFullscreen,
    }).catch(() => {
      if (active) setWindowError("无法检查显示器状态");
    });
    const refresh = listen("island:refresh", () =>
      window.dispatchEvent(new Event("resize")),
    );
    return () => {
      active = false;
      void refresh.then((stop) => stop());
    };
  }, [preferences.avoidFullscreen]);
  useEffect(() => {
    if (!islandNative) return;
    surfaceReady.current = invoke("island_surface", {
      theme: preferences.theme,
      glass: preferences.glass,
    })
      .then(() => {
        window.dispatchEvent(new Event("resize"));
      })
      .catch(() => setWindowError("无法更新窗口背景"));
  }, [preferences.theme, preferences.glass]);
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
      const zoomFactor =
        frame.current.offsetWidth > 0
          ? b.width / frame.current.offsetWidth
          : 1;
      const radius =
        parseFloat(getComputedStyle(frame.current).borderTopLeftRadius) *
        zoomFactor;
      try {
        const done = await invoke<boolean>("island_snap", {
          rect: { x: b.x, y: b.y, width: b.width, height: b.height, radius },
        });
        if (active && !done) timer = setTimeout(() => void snap(), 160);
        else if (active) setDragging(false);
      } catch {
        if (active) {
          setWindowError("无法吸附到屏幕边缘");
          setDragging(false);
        }
      }
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void snap(), 180);
    };
    startSnap.current = schedule;
    void listen<Attachment | null>("island:attachment", (event) => {
      attached.current = event.payload;
      setAttachment(event.payload);
    }).then(keep);
    void listen("island:locate", () => {
      setLocateSignal((count) => count + 1);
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
    if (!islandNative || appliedSize.current.width === visualWidth)
      return;
    appliedSize.current = {
      width: visualWidth,
      height: appliedSize.current.height,
    };
    void invoke("island_resize", {
      ...appliedSize.current,
      edge: preferences.dock === "bottom" ? "ne" : "se",
    }).catch(() => setWindowError("无法调整窗口大小"));
  }, [visualWidth, preferences.dock]);
  useEffect(() => {
    if (!islandNative || appliedDock.current === preferences.dock) return;
    appliedDock.current = preferences.dock;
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
      const zoomFactor =
        frame.current.offsetWidth > 0
          ? bounds.width / frame.current.offsetWidth
          : 1;
      const radius =
        parseFloat(getComputedStyle(frame.current).borderTopLeftRadius) *
        zoomFactor;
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
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === frame.current) schedule();
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(frame.current);
    frame.current.addEventListener("transitionend", onTransitionEnd);
    window.addEventListener("resize", schedule);
    schedule();
    // Hidden WebViews can suspend animation frames. Bootstrap the hit region without waiting on one.
    const fallback = setTimeout(() => void update(), 100);
    return () => {
      active = false;
      clearTimeout(fallback);
      observer.disconnect();
      frame.current?.removeEventListener("transitionend", onTransitionEnd);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(raf);
    };
  }, [preferences.dock, preferences.scale, attachment]);
  return (
    <div className={`island-viewport dock-${preferences.dock}`}>
      <Island
        frameRef={frame}
        attachment={attachment}
        dragging={dragging}
        locateSignal={locateSignal}
        preferences={preferences}
        snapshot={snapshot}
        error={windowError || preferenceError || error}
        preview={!islandNative}
        onDrag={
          islandNative
            ? () => {
                attached.current = null;
                setAttachment(null);
                setDragging(true);
                startSnap.current();
                void invoke("island_drag").catch(() => {
                  setDragging(false);
                  setWindowError("无法移动灵动岛");
                });
              }
            : undefined
        }
        onResize={
          islandNative
            ? async (size, edge: ResizeEdge) => {
                const oldHeight = appliedSize.current.height;
                // Keep enough backing surface for the previous CSS transition frame.
                // The OS hit region still follows only the visible, content-sized island.
                const reserved = {
                  ...size,
                  height: Math.max(oldHeight, size.height),
                };
                appliedSize.current = reserved;
                await invoke("island_resize", {
                  ...reserved,
                  edge:
                    oldHeight !== reserved.height &&
                    preferences.dock === "bottom"
                      ? edge === "w"
                        ? "nw"
                        : "ne"
                      : edge,
                });
              }
            : undefined
        }
        onSizeChange={(size) => {
          appliedSize.current = { ...appliedSize.current, width: size.width };
          change({ ...preferences, width: size.width });
        }}
        onPreferencesChange={change}
        onWidgetsChange={(widgets) => change({ ...preferences, widgets })}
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
