import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Island from "./Island";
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
        opened ? {} : { dock: preferences.dock },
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
      <div className="island-preview-scene" aria-label="灵动岛预览">
        <div className={`island-preview-stage dock-${preferences.dock}`}>
          <Island
            preferences={preferences}
            snapshot={snapshot}
            preview
            onOpenMain={onNavigate}
          />
        </div>
      </div>
      <div className="island-options">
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
