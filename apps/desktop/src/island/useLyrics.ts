import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  decodeLyrics,
  hasEffectiveLyrics,
  parseLrc,
  type LyricLine,
  type LyricsResponse,
} from "./lyrics";
import type { MediaTrack } from "./mediaModel";
import { islandNative } from "./useIsland";

export type LyricsState = {
  lines: LyricLine[];
  plain: string;
  synced: boolean;
  loading: boolean;
  source: string;
  status: "idle" | "loading" | "ok" | "not_found" | "incomplete" | "error";
  message: string;
  offset: number;
  setOffset: (value: number | ((prev: number) => number)) => void;
  retry: () => void;
  importFile: (file: File) => Promise<void>;
};

export function useLyrics(track: MediaTrack | null | undefined): LyricsState {
  const [lines, setLines] = useState<LyricLine[]>([]);
  const [plain, setPlain] = useState("");
  const [synced, setSynced] = useState(false);
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState("");
  const [status, setStatus] = useState<LyricsState["status"]>("idle");
  const [message, setMessage] = useState("");
  const [offset, setOffset] = useState(0);
  const [manualOverride, setManualOverride] = useState(false);
  const generation = useRef(0);
  const lastTrackKey = useRef<string | undefined>(undefined);
  const lastSongId = useRef<number | null | undefined>(undefined);

  const fetchLyrics = useCallback(
    async (target: MediaTrack, force: boolean) => {
      if (!islandNative || !target.title.trim()) return;
      const expected = ++generation.current;
      setLoading(true);
      setStatus("loading");
      setMessage("");
      try {
        const res = await invoke<LyricsResponse>("media_lyrics", {
          source: target.source,
          title: target.title,
          artist: target.artist,
          album: target.album,
          durationMs: target.durationMs,
          songId: target.songId ?? null,
          force,
        });
        if (expected !== generation.current) return;
        if (res.status === "ok" && hasEffectiveLyrics(res.lines, res.plain)) {
          setLines(res.lines);
          setPlain(res.plain);
          setSynced(res.synced && res.lines.length > 0);
          setSource(res.source);
          setStatus("ok");
          setMessage(res.source ? `来源：${res.source}` : "");
        } else {
          setLines([]);
          setPlain("");
          setSynced(false);
          setSource("");
          setStatus(res.status === "ok" ? "not_found" : res.status);
          setMessage(
            res.status === "ok" ? "暂无歌词" : res.message || "未找到歌词",
          );
        }
      } catch (reason) {
        if (expected !== generation.current) return;
        setLines([]);
        setPlain("");
        setSynced(false);
        setSource("");
        setStatus("error");
        setMessage(String(reason));
      } finally {
        if (expected === generation.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const trackKey = track?.key;
    const songId = track?.songId ?? null;
    const keyChanged = trackKey !== lastTrackKey.current;
    const songIdArrived =
      !keyChanged &&
      !manualOverride &&
      songId !== null &&
      songId !== lastSongId.current &&
      source !== "网易云音乐";

    if (keyChanged) {
      lastTrackKey.current = trackKey;
      lastSongId.current = songId;
      generation.current++;
      setLoading(false);
      setLines([]);
      setPlain("");
      setSynced(false);
      setSource("");
      setStatus("idle");
      setMessage("");
      setOffset(0);
      setManualOverride(false);
    } else if (songIdArrived) {
      lastSongId.current = songId;
    }

    if (track && (keyChanged || songIdArrived)) {
      void fetchLyrics(track, false);
    }
  }, [track, manualOverride, source, fetchLyrics]);

  const retry = useCallback(() => {
    if (!track) return;
    setManualOverride(false);
    void fetchLyrics(track, true);
  }, [track, fetchLyrics]);

  const importFile = useCallback(async (file: File) => {
    const expected = ++generation.current;
    setLoading(false);
    if (file.size > 512_000) {
      setStatus("error");
      setMessage("歌词文件过大（上限 500 KB）");
      return;
    }
    try {
      const raw = decodeLyrics(await file.arrayBuffer());
      if (expected !== generation.current) return;
      const parsed = parseLrc(raw);
      setManualOverride(true);
      setLines(parsed);
      setPlain(parsed.length ? "" : raw.trim());
      setSynced(parsed.length > 0);
      setSource("本地歌词");
      setStatus("ok");
      setOffset(0);
      setMessage(`本地歌词 · ${file.name}`);
    } catch {
      if (expected === generation.current) {
        setStatus("error");
        setMessage("无法读取歌词文件");
      }
    }
  }, []);

  return {
    lines,
    plain,
    synced,
    loading,
    source,
    status,
    message,
    offset,
    setOffset,
    retry,
    importFile,
  };
}
