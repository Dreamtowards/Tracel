import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { islandNative } from "./useIsland";
import type { IslandSnapshot } from "./model";
import {
  snapshotToPerformanceFallback,
  type CpuFrequencySnapshot,
  type PerformanceHistoryPoint,
  type PerformanceSnapshot,
} from "./performanceModel";

function useNativePerformanceSnapshot<T>(active: boolean, command: string): T | null {
  const [nativeData, setNativeData] = useState<T | null>(null);

  useEffect(() => {
    if (!active || !islandNative) return;
    let alive = true;
    let epoch = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async (expected: number) => {
      try {
        const next = await invoke<T>(command);
        if (!alive || expected !== epoch) return;
        setNativeData(next);
      } catch {
        /* Retain last snapshot if a single read fails while keeping lease logic clean. */
      }
      if (alive && expected === epoch && !document.hidden) {
        timer = setTimeout(() => void poll(expected), 1000);
      }
    };

    const onVisibility = () => {
      epoch++;
      clearTimeout(timer);
      if (!document.hidden) void poll(epoch);
    };

    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      epoch++;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, command]);

  return active ? nativeData : null;
}

export function useCpuFrequency(active: boolean): CpuFrequencySnapshot | null {
  return useNativePerformanceSnapshot<CpuFrequencySnapshot>(active, "island_cpu_frequency");
}

export function usePerformance(
  active: boolean,
  snapshot: IslandSnapshot | null,
): PerformanceSnapshot | null {
  const nativeData = useNativePerformanceSnapshot<PerformanceSnapshot>(active, "island_performance");
  const previewHistory = useRef<PerformanceHistoryPoint[]>([]);

  // Keep a lightweight local fallback history when running outside native Tauri (e.g. browser preview).
  const latest = snapshot?.collection.latest;
  const settings = snapshot?.collection.settings;
  useEffect(() => {
    if (islandNative) return;
    if (!latest || !settings?.enabled) return;
    const now = latest.capturedAtMs;
    const prev = previewHistory.current;
    if (prev.at(-1)?.atMs === now) return;
    const ramPercent =
      settings.ram &&
      latest.memoryUsedBytes != null &&
      latest.memoryTotalBytes != null &&
      latest.memoryTotalBytes > 0
        ? (100 * latest.memoryUsedBytes) / latest.memoryTotalBytes
        : null;
    const gpuUtil =
      settings.gpu && latest.gpus?.length
        ? Math.max(
            ...latest.gpus.map((g) => g.utilizationPercent ?? 0),
          )
        : null;
    const nextPoint: PerformanceHistoryPoint = {
      atMs: now,
      cpuPercent: settings.cpu ? (latest.cpuPercent ?? null) : null,
      gpuPercent: gpuUtil,
      ramPercent,
      diskReadBps: settings.disk ? (latest.diskReadBytesPerSecond ?? null) : null,
      diskWriteBps: settings.disk ? (latest.diskWriteBytesPerSecond ?? null) : null,
      netRxBps: settings.network
        ? (latest.networkReceiveBytesPerSecond ?? null)
        : null,
      netTxBps: settings.network
        ? (latest.networkSendBytesPerSecond ?? null)
        : null,
    };
    previewHistory.current = [...prev.filter((p) => now - p.atMs <= 60_000), nextPoint].slice(-60);
  }, [latest, settings]);

  if (islandNative && nativeData && nativeData.capturedAtMs > 0) {
    return nativeData;
  }
  return snapshotToPerformanceFallback(snapshot, previewHistory.current);
}
