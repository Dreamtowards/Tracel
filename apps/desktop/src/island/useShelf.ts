import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { islandNative } from "./useIsland";

export interface ShelfItem {
  path: string;
  name: string;
  dir: string;
  ext: string;
  kind: string;
  sizeBytes: number | null;
  exists: boolean;
  addedAtMs: number;
}

export interface ClipItem {
  id: string;
  text: string;
  at: string;
  atMs: number;
  pinned: boolean;
}

export interface ClipboardSnapshot {
  enabled: boolean;
  items: ClipItem[];
}

export function formatFileSize(
  bytes: number | null,
  kind: string,
  exists: boolean,
): string {
  if (!exists) return "已移动";
  if (kind === "folder" || bytes === null) return "文件夹";
  const kb = 1024;
  if (bytes >= kb * kb * kb) return `${(bytes / (kb * kb * kb)).toFixed(1)} GB`;
  if (bytes >= kb * kb) return `${(bytes / (kb * kb)).toFixed(1)} MB`;
  if (bytes >= kb) return `${(bytes / kb).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function previewClipText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const PREVIEW_SHELF: ShelfItem[] = [
  {
    path: "C:\\Users\\Demo\\Documents\\设计稿-2026.pdf",
    name: "设计稿-2026.pdf",
    dir: "C:\\Users\\Demo\\Documents",
    ext: "pdf",
    kind: "doc",
    sizeBytes: 2_480_120,
    exists: true,
    addedAtMs: 1,
  },
  {
    path: "C:\\Users\\Demo\\Pictures\\Cover.png",
    name: "Cover.png",
    dir: "C:\\Users\\Demo\\Pictures",
    ext: "png",
    kind: "image",
    sizeBytes: 642_000,
    exists: true,
    addedAtMs: 2,
  },
  {
    path: "C:\\Users\\Demo\\Projects\\Tracel",
    name: "Tracel",
    dir: "C:\\Users\\Demo\\Projects",
    ext: "",
    kind: "folder",
    sizeBytes: null,
    exists: true,
    addedAtMs: 3,
  },
];

const PREVIEW_CLIPBOARD: ClipboardSnapshot = {
  enabled: true,
  items: [
    {
      id: "preview-1",
      text: "https://github.com/Renly1994/xiaotang-daozai",
      at: "08:52",
      atMs: 1,
      pinned: true,
    },
    {
      id: "preview-2",
      text: "feat(desktop): add persistent file shelf and clipboard history",
      at: "08:48",
      atMs: 2,
      pinned: false,
    },
    {
      id: "preview-3",
      text: "npm run typecheck && npm test",
      at: "08:30",
      atMs: 3,
      pinned: false,
    },
  ],
};

export function useShelf(preview = false) {
  const live = islandNative && !preview;
  const [items, setItems] = useState<ShelfItem[]>(() =>
    live ? [] : PREVIEW_SHELF,
  );
  const [clipboard, setClipboard] = useState<ClipboardSnapshot>(() =>
    live ? { enabled: true, items: [] } : PREVIEW_CLIPBOARD,
  );
  const [notice, setNotice] = useState("");

  const flashNotice = useCallback((message: string) => {
    setNotice(message);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 2600);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!live) return;
    let active = true;
    const unlisteners: (() => void)[] = [];

    void invoke<ShelfItem[]>("shelf_list")
      .then((next) => {
        if (active) setItems(next);
      })
      .catch(() => {});

    void invoke<ClipboardSnapshot>("clipboard_list")
      .then((next) => {
        if (active) setClipboard(next);
      })
      .catch(() => {});

    void listen<ShelfItem[]>("island:shelf-changed", (event) => {
      if (active && Array.isArray(event.payload)) setItems(event.payload);
    }).then((unlisten) => {
      if (active) unlisteners.push(unlisten);
      else unlisten();
    });

    void listen<ClipboardSnapshot>("island:clipboard-changed", (event) => {
      if (active && event.payload) setClipboard(event.payload);
    }).then((unlisten) => {
      if (active) unlisteners.push(unlisten);
      else unlisten();
    });

    return () => {
      active = false;
      unlisteners.forEach((fn) => fn());
    };
  }, [live]);

  const addPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length) return;
      if (!live) return;
      try {
        const next = await invoke<ShelfItem[]>("shelf_add_paths", { paths });
        setItems(next);
      } catch (reason) {
        flashNotice(String(reason));
      }
    },
    [live, flashNotice],
  );

  const pickFiles = useCallback(async () => {
    if (!live) return;
    try {
      const next = await invoke<ShelfItem[]>("shelf_pick_files");
      setItems(next);
    } catch (reason) {
      flashNotice(String(reason));
    }
  }, [live, flashNotice]);

  const removeFile = useCallback(
    async (path: string) => {
      if (!live) {
        setItems((prev) => prev.filter((item) => item.path !== path));
        return;
      }
      try {
        const next = await invoke<ShelfItem[]>("shelf_remove", { path });
        setItems(next);
      } catch (reason) {
        flashNotice(String(reason));
      }
    },
    [live, flashNotice],
  );

  const clearFiles = useCallback(async () => {
    if (!live) {
      setItems([]);
      flashNotice("置物架已清空（原文件未删除）");
      return;
    }
    try {
      const next = await invoke<ShelfItem[]>("shelf_clear");
      setItems(next);
      flashNotice("置物架已清空（原文件未删除）");
    } catch (reason) {
      flashNotice(String(reason));
    }
  }, [live, flashNotice]);

  const openFile = useCallback(
    async (path: string) => {
      if (!live) {
        flashNotice("预览模式不支持打开系统文件");
        return;
      }
      try {
        await invoke("shelf_open", { path });
      } catch (reason) {
        flashNotice(String(reason));
      }
    },
    [live, flashNotice],
  );

  const revealFile = useCallback(
    async (path: string) => {
      if (!live) return;
      try {
        await invoke("shelf_reveal", { path });
      } catch (reason) {
        flashNotice(String(reason));
      }
    },
    [live, flashNotice],
  );

  const copyText = useCallback(
    async (text: string): Promise<boolean> => {
      if (live) {
        try {
          await invoke("clipboard_copy", { text });
          return true;
        } catch (reason) {
          flashNotice(String(reason));
          return false;
        }
      }
      try {
        await navigator.clipboard?.writeText(text);
      } catch {
        // Preview fallback when clipboard API is blocked.
      }
      return true;
    },
    [live, flashNotice],
  );

  const togglePinClip = useCallback(
    async (id: string) => {
      if (!live) {
        setClipboard((prev) => ({
          ...prev,
          items: prev.items.map((item) =>
            item.id === id ? { ...item, pinned: !item.pinned } : item,
          ),
        }));
        return;
      }
      try {
        const next = await invoke<ClipboardSnapshot>("clipboard_toggle_pin", {
          id,
        });
        setClipboard(next);
      } catch (reason) {
        flashNotice(String(reason));
      }
    },
    [live, flashNotice],
  );

  const removeClip = useCallback(
    async (id: string) => {
      if (!live) {
        setClipboard((prev) => ({
          ...prev,
          items: prev.items.filter((item) => item.id !== id),
        }));
        return;
      }
      try {
        const next = await invoke<ClipboardSnapshot>("clipboard_remove", { id });
        setClipboard(next);
      } catch (reason) {
        flashNotice(String(reason));
      }
    },
    [live, flashNotice],
  );

  const clearRecentClips = useCallback(async () => {
    if (!live) {
      setClipboard((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.pinned),
      }));
      flashNotice("已清空未固定记录");
      return;
    }
    try {
      const next = await invoke<ClipboardSnapshot>("clipboard_clear_recent");
      setClipboard(next);
      flashNotice("已清空未固定记录");
    } catch (reason) {
      flashNotice(String(reason));
    }
  }, [live, flashNotice]);

  const setClipboardEnabled = useCallback(
    async (enabled: boolean) => {
      if (!live) {
        setClipboard((prev) => ({ ...prev, enabled }));
        return;
      }
      try {
        const next = await invoke<ClipboardSnapshot>("clipboard_set_enabled", {
          enabled,
        });
        setClipboard(next);
      } catch (reason) {
        flashNotice(String(reason));
      }
    },
    [live, flashNotice],
  );

  return {
    items,
    clipboard,
    notice,
    addPaths,
    pickFiles,
    removeFile,
    clearFiles,
    openFile,
    revealFile,
    copyText,
    togglePinClip,
    removeClip,
    clearRecentClips,
    setClipboardEnabled,
  };
}

export type ShelfController = ReturnType<typeof useShelf>;
