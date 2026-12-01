import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  parsePreferences,
  preferencesKey,
  type IslandPreferences,
  type IslandSnapshot,
} from "./model";

export const islandNative = isTauri();

function readPreferences() {
  try {
    return parsePreferences(localStorage.getItem(preferencesKey));
  } catch {
    return parsePreferences(null);
  }
}

export function useIslandPreferences() {
  const [preferences, setPreferences] = useState(readPreferences);
  const [error, setError] = useState("");
  useEffect(() => {
    const sync = () => setPreferences(readPreferences());
    window.addEventListener("storage", sync);
    window.addEventListener("tracel:island-preferences", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("tracel:island-preferences", sync);
    };
  }, []);
  return {
    preferences,
    error,
    change: (next: IslandPreferences) => {
      try {
        localStorage.setItem(preferencesKey, JSON.stringify(next));
        setError("");
        setPreferences(next);
        window.dispatchEvent(new Event("tracel:island-preferences"));
      } catch {
        setError("无法保存外观设置，请检查本地存储。");
      }
    },
  };
}

export function useIslandSnapshot() {
  const [snapshot, setSnapshot] = useState<IslandSnapshot | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!islandNative) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await invoke<IslandSnapshot>("island_snapshot");
        if (active) {
          setSnapshot(next);
          setError("");
        }
      } catch {
        if (active) {
          setError("暂时无法读取数据");
          setSnapshot((previous) =>
            previous
              ? { ...previous, microphone: { available: false, apps: [] } }
              : previous,
          );
        }
      }
      if (active) timer = setTimeout(poll, 2000);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  return { snapshot, error };
}
