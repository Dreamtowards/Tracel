import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { nativeClient } from "../../native";
import type { AudioSourceMode, VisualizerFrameDto } from "../types";
import { AudioSignalEngine } from "./AudioSignalEngine";

export type VisualizerAudioStatus = {
  mode: AudioSourceMode;
  setMode: (mode: AudioSourceMode) => void;
  nativeAvailable: boolean;
  audible: boolean;
  error: string;
  engine: AudioSignalEngine;
};

const SOURCE_STORAGE_KEY = "tracel.visualizer.source.v1";

function readInitialMode(): AudioSourceMode {
  try {
    const saved = localStorage.getItem(SOURCE_STORAGE_KEY);
    if (saved === "demo" || saved === "system") {
      return nativeClient ? saved : "demo";
    }
  } catch {
    // Ignore storage read failure and fall back cleanly.
  }
  return nativeClient ? "system" : "demo";
}

export function useVisualizerAudio(active: boolean): VisualizerAudioStatus {
  const [mode, setModeState] = useState<AudioSourceMode>(readInitialMode);
  const [audible, setAudible] = useState(false);
  const [error, setError] = useState("");
  const engineRef = useRef<AudioSignalEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new AudioSignalEngine();
    engineRef.current.setMode(mode);
  }

  const setMode = (next: AudioSourceMode) => {
    const resolved: AudioSourceMode =
      next === "system" && !nativeClient ? "demo" : next;
    setModeState(resolved);
    engineRef.current?.setMode(resolved);
    setError("");
    if (resolved === "demo") setAudible(false);
    try {
      localStorage.setItem(SOURCE_STORAGE_KEY, resolved);
    } catch {
      // Ignore storage write failure.
    }
  };

  useEffect(() => {
    engineRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    if (!active || !nativeClient || mode !== "system") {
      setAudible(false);
      return;
    }
    let alive = true;
    let epoch = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async (expected: number) => {
      try {
        const frame = await invoke<VisualizerFrameDto>("visualizer_spectrum");
        if (!alive || expected !== epoch) return;
        engineRef.current?.ingestNativeFrame(frame);
        setError(frame.error ?? "");
        const hasEnergy =
          !!frame.bands &&
          (frame.rms > 0.005 || frame.bands.some((band) => band > 0.045));
        setAudible(hasEnergy);
      } catch (reason) {
        if (alive && expected === epoch) {
          engineRef.current?.ingestNativeFrame(null);
          setError(String(reason));
          setAudible(false);
        }
      }
      if (alive && expected === epoch && !document.hidden) {
        timer = setTimeout(() => void poll(expected), 22);
      }
    };

    const visibility = () => {
      epoch++;
      clearTimeout(timer);
      if (document.hidden) {
        engineRef.current?.ingestNativeFrame(null);
        setAudible(false);
      } else {
        void poll(epoch);
      }
    };

    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      alive = false;
      epoch++;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [active, mode]);

  return {
    mode,
    setMode,
    nativeAvailable: nativeClient,
    audible,
    error,
    engine: engineRef.current,
  };
}
