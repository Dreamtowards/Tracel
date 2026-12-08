import type { VisualizerScene } from "./types";

const CONFIG_PREFIX = "tracel.visualizer.cfg.v1.";
const MINE_PREFIX = "tracel.visualizer.mine.v1.";
const SCENE_KEY = "tracel.visualizer.scene.v1";
const HUD_KEY = "tracel.visualizer.hud.v1";

export type SavedSceneConfig = {
  preset: string;
  values: Record<string, number>;
};

export type VisualizerUiPrefs = {
  showMediaHud: boolean;
  showSpectrumBar: boolean;
};

export function loadActiveSceneId(fallback: string): string {
  try {
    return localStorage.getItem(SCENE_KEY) || fallback;
  } catch {
    return fallback;
  }
}

export function saveActiveSceneId(id: string) {
  try {
    localStorage.setItem(SCENE_KEY, id);
  } catch {
    // Ignore storage failures.
  }
}

export function loadUiPrefs(): VisualizerUiPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(HUD_KEY) || "null");
    return {
      showMediaHud: raw?.showMediaHud !== false,
      showSpectrumBar: raw?.showSpectrumBar === true,
    };
  } catch {
    return { showMediaHud: true, showSpectrumBar: false };
  }
}

export function saveUiPrefs(prefs: VisualizerUiPrefs) {
  try {
    localStorage.setItem(HUD_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures.
  }
}

export function resolveSceneState<T extends Record<string, number>>(
  scene: VisualizerScene<T>,
): {
  preset: string;
  values: T;
  customDefault: T | null;
} {
  let customDefault: T | null = null;
  try {
    const rawMine = JSON.parse(
      localStorage.getItem(`${MINE_PREFIX}${scene.id}`) || "null",
    );
    if (rawMine && typeof rawMine === "object") {
      customDefault = mergeNumericParams(
        scene.presets[scene.defaultPreset].values,
        rawMine,
      );
    }
  } catch {
    customDefault = null;
  }

  let saved: SavedSceneConfig | null = null;
  try {
    const raw = JSON.parse(
      localStorage.getItem(`${CONFIG_PREFIX}${scene.id}`) || "null",
    );
    if (raw && typeof raw === "object" && typeof raw.preset === "string") {
      saved = raw as SavedSceneConfig;
    }
  } catch {
    saved = null;
  }

  const fallbackPreset = scene.defaultPreset;
  const preset =
    saved && (saved.preset === "CUSTOM" ? !!customDefault : saved.preset in scene.presets)
      ? saved.preset
      : customDefault
        ? "CUSTOM"
        : fallbackPreset;

  const base =
    preset === "CUSTOM" && customDefault
      ? customDefault
      : scene.presets[preset]?.values ?? scene.presets[fallbackPreset].values;

  const values =
    saved && saved.preset === preset && saved.values
      ? mergeNumericParams(base, saved.values)
      : { ...base };

  return { preset, values, customDefault };
}

export function saveSceneState(
  sceneId: string,
  preset: string,
  values: Record<string, number>,
) {
  try {
    localStorage.setItem(
      `${CONFIG_PREFIX}${sceneId}`,
      JSON.stringify({ preset, values }),
    );
  } catch {
    // Ignore storage failures.
  }
}

export function saveSceneCustomDefault(
  sceneId: string,
  values: Record<string, number>,
) {
  try {
    localStorage.setItem(`${MINE_PREFIX}${sceneId}`, JSON.stringify(values));
  } catch {
    // Ignore storage failures.
  }
}

export function mergeNumericParams<T extends Record<string, number>>(
  base: T,
  patch: Record<string, unknown>,
): T {
  const next: Record<string, number> = { ...base };
  for (const key of Object.keys(base)) {
    const v = patch[key];
    if (typeof v === "number" && Number.isFinite(v)) {
      next[key] = v;
    }
  }
  return next as T;
}
