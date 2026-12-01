import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { islandNative } from "./useIsland";
import type { MediaAction, MediaSnapshot } from "./mediaModel";

export function useMedia(active: boolean) {
  const [snapshot, setSnapshot] = useState<MediaSnapshot | null>(null);
  const [error, setError] = useState("");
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
      artworkFor: latest.current?.track?.key ?? null,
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
    setError("");
  }, []);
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
        if (alive && expected === version.current) setError(String(reason));
      }
      if (alive && started === epoch && !document.hidden)
        timer = setTimeout(() => void poll(started), 1200);
    };
    const visibility = () => {
      epoch++;
      version.current++;
      clearTimeout(timer);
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
      setError("");
      const expected = ++version.current;
      try {
        await invoke("media_control", {
          action,
          source: latest.current?.track?.source ?? null,
          trackKey: latest.current?.track?.key ?? null,
          value: value ?? null,
        });
        await read(expected);
      } catch (reason) {
        if (mounted.current && expected === version.current)
          setError(String(reason));
      } finally {
        mutation.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [read],
  );
  return { snapshot, error, busy, control };
}
