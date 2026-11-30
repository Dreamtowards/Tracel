import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Island from "./Island";
import { Slider } from "../components/ui/Slider";
import {
  islandNative,
  useIslandPreferences,
  useIslandSnapshot,
} from "./useIsland";
import "./island.css";

export default function IslandSettings({
  onNavigate,
}: {
  onNavigate: (page: "timeline" | "quota" | "metrics" | "island") => void;
}) {
  const {
    preferences,
    change,
    error: preferenceError,
  } = useIslandPreferences();
  const { snapshot } = useIslandSnapshot();
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previewAttached, setPreviewAttached] = useState(false);
  useEffect(() => {
    if (!islandNative) return;
    let active = true;
    const read = () => {
      void invoke<boolean>("island_is_open")
        .then((value) => {
          if (active) setOpened(value);
        })
        .catch(() => {
          if (active) setError("无法读取灵动岛状态");
        });
    };
    read();
    const timer = setInterval(read, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  const toggle = async () => {
    setBusy(true);
    setError("");
    try {
      await invoke(
        opened ? "island_close" : "island_open",
        opened
          ? {}
          : {
              dock: preferences.dock,
              width: preferences.width,
              height: preferences.height,
            },
      );
      setOpened(!opened);
    } catch (reason) {
      setError(`无法${opened ? "关闭" : "开启"}灵动岛：${String(reason)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="island-settings">
      <header className="island-settings-head">
        <h1>灵动岛</h1>
        <button
          className={`island-launch${opened ? " is-open" : ""}`}
          disabled={!islandNative || busy}
          onClick={() => void toggle()}
        >
          {busy ? "请稍候…" : opened ? "关闭" : "开启"}
        </button>
      </header>
      <div
        className="island-preview-scene"
        aria-label="灵动岛预览"
        style={{ height: Math.max(350, preferences.height + 56) }}
      >
        <div className="island-preview-controls" aria-label="预览形态">
          <button
            aria-pressed={!previewAttached}
            onClick={() => setPreviewAttached(false)}
          >
            悬浮
          </button>
          <button
            aria-pressed={previewAttached}
            onClick={() => setPreviewAttached(true)}
          >
            贴边
          </button>
        </div>
        <div className={`island-preview-stage dock-${preferences.dock}`}>
          <Island
            attachment={previewAttached ? preferences.dock : null}
            preferences={preferences}
            snapshot={snapshot}
            preview
            onOpenMain={onNavigate}
            onSizeChange={(size) => change({ ...preferences, ...size })}
          />
        </div>
      </div>
      <div className="island-options">
        {(
          [
            ["width", "宽度", 340, 800, 10],
            ["height", "高度", 260, 600, 10],
          ] as const
        ).map(([key, label, min, max, step]) => (
          <section className="island-option-row" key={key}>
            <h2 id={`island-${key}-label`}>{label}</h2>
            <div className="island-padding-control">
              <Slider
                aria-labelledby={`island-${key}-label`}
                min={min}
                max={max}
                step={step}
                value={[preferences[key]]}
                onValueChange={([value]) =>
                  change({ ...preferences, [key]: value })
                }
              />
              <span>{preferences[key]} px</span>
            </div>
          </section>
        ))}
        <section className="island-option-row">
          <h2 id="island-padding-label">内边距</h2>
          <div className="island-padding-control">
            <Slider
              aria-labelledby="island-padding-label"
              min={12}
              max={32}
              step={1}
              value={[preferences.padding]}
              onValueChange={([padding]) => change({ ...preferences, padding })}
            />
            <span>{preferences.padding} px</span>
          </div>
        </section>
        <section className="island-option-row">
          <h2>外观</h2>
          <div className="island-segmented">
            {(
              [
                ["midnight", "深色"],
                ["cream", "浅色"],
              ] as const
            ).map(([theme, label]) => (
              <button
                key={theme}
                aria-pressed={preferences.theme === theme}
                onClick={() => change({ ...preferences, theme })}
              >
                {label}
              </button>
            ))}
          </div>
        </section>
        <section className="island-option-row">
          <h2>位置</h2>
          <div className="island-segmented">
            <button
              aria-pressed={preferences.dock === "top"}
              onClick={() => change({ ...preferences, dock: "top" })}
            >
              顶部
            </button>
            <button
              aria-pressed={preferences.dock === "bottom"}
              onClick={() => change({ ...preferences, dock: "bottom" })}
            >
              底部
            </button>
          </div>
        </section>
      </div>
      {(error || preferenceError) && (
        <p className="island-settings-error" role="alert">
          {error || preferenceError}
        </p>
      )}
    </main>
  );
}
