import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { islandNative } from "./useIsland";
import type { MediaAction, MediaSnapshot } from "./mediaModel";

const freshnessMs = 10_000;
export function mediaSnapshotStale(
  snapshot: MediaSnapshot | null,
  now: number,
  readError: string,
) {
  return (
    !snapshot ||
    !!readError ||
    !Number.isFinite(snapshot.capturedAtMs) ||
    snapshot.capturedAtMs > now ||
    now - snapshot.capturedAtMs > freshnessMs
  );
}

export function useMedia(active: boolean) {
  const [snapshot, setSnapshot] = useState<MediaSnapshot | null>(null);
  const [readError, setReadError] = useState("");
  const [controlError, setControlError] = useState("");
  const [checkedAt, setCheckedAt] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const latest = useRef<MediaSnapshot | null>(null);
  const mutation = useRef(false);
  const version = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      version.current++;
    };
  }, []);
  const read = useCallback(async (expected: number) => {
    const next = await invoke<MediaSnapshot>("media_now_playing", {
      artworkFor: latest.current?.track?.artwork
        ? (latest.current.track.key ?? null)
        : null,
    });
    if (!mounted.current || version.current !== expected) return;
    if (
      next.track &&
      next.track.key === latest.current?.track?.key &&
      !next.track.artwork
    )
      next.track.artwork = latest.current.track.artwork;
    latest.current = next;
    setSnapshot(next);
    setCheckedAt(Date.now());
    setReadError("");
  }, []);
  useEffect(() => {
    if (!snapshot || !active) return;
    const now = Date.now();
    const remaining = snapshot.capturedAtMs + freshnessMs - now;
    if (!Number.isFinite(remaining) || remaining < 0) {
      setCheckedAt(now);
      return;
    }
    // One deadline per successful read, rather than a separate high-frequency
    // freshness poll. Visibility changes also refresh the age before resuming IPC.
    const timer = setTimeout(
      () => setCheckedAt(Date.now()),
      Math.min(freshnessMs + 1, remaining + 1),
    );
    return () => clearTimeout(timer);
  }, [snapshot, active]);
  useEffect(() => {
    if (!controlError) return;
    const timer = setTimeout(() => setControlError(""), 4000);
    return () => clearTimeout(timer);
  }, [controlError]);
  useEffect(() => {
    if (!active || !islandNative) return;
    let alive = true;
    let epoch = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (started: number) => {
      const expected = version.current;
      try {
        if (!mutation.current) await read(expected);
      } catch (reason) {
        if (alive && expected === version.current) {
          setReadError(String(reason));
          setCheckedAt(Date.now());
        }
      }
      if (alive && started === epoch && !document.hidden) {
        const delay = latest.current?.track?.playing ? 650 : 1200;
        timer = setTimeout(() => void poll(started), delay);
      }
    };
    const visibility = () => {
      epoch++;
      version.current++;
      clearTimeout(timer);
      setCheckedAt(Date.now());
      if (!document.hidden) void poll(epoch);
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      alive = false;
      epoch++;
      clearTimeout(timer);
      version.current++;
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [active, read]);
  const control = useCallback(
    async (action: MediaAction, value?: number) => {
      if (!islandNative || mutation.current) return;
      mutation.current = true;
      setBusy(true);
      setControlError("");
      const expected = ++version.current;
      try {
        await invoke("media_control", {
          action,
          source: latest.current?.track?.source ?? null,
          trackKey: latest.current?.track?.key ?? null,
          value: value ?? null,
        });
        try {
          await read(expected);
        } catch (reason) {
          if (mounted.current && expected === version.current) {
            setReadError(String(reason));
            setCheckedAt(Date.now());
          }
        }
      } catch (reason) {
        if (mounted.current && expected === version.current)
          setControlError(String(reason));
      } finally {
        mutation.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [read],
  );
  return {
    snapshot,
    error: readError || controlError,
    readError,
    controlError,
    stale: mediaSnapshotStale(snapshot, checkedAt, readError),
    busy,
    control,
  };
}
