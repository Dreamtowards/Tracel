import type { IslandLayout, IslandPreferences } from "./model";
export const layoutPresets = [
  {
    id: "work",
    name: "工作",
    description: "额度与电量，打开额度页",
    layout: {
      widgets: ["quota", "battery"],
      widgetLayout: "inline",
      startPage: "quota",
      compactMedia: false,
    },
  },
  {
    id: "music",
    name: "音乐",
    description: "保留音乐信息，精简常驻组件",
    layout: {
      widgets: ["battery"],
      widgetLayout: "inline",
      startPage: "media",
      compactMedia: true,
    },
  },
  {
    id: "monitor",
    name: "系统监控",
    description: "CPU、GPU、RAM 与网络磁盘",
    layout: {
      widgets: [
        "cpu",
        "gpu",
        "memory",
        "networkUp",
        "networkDown",
        "diskRead",
        "diskWrite",
      ],
      widgetLayout: "stacked",
      startPage: "overview",
      compactMedia: false,
    },
  },
] as const satisfies readonly {
  id: string;
  name: string;
  description: string;
  layout: IslandLayout;
}[];
export type PresetId = (typeof layoutPresets)[number]["id"];
function currentLayout(p: IslandPreferences): IslandLayout {
  return {
    automatic: p.automatic,
    widgets: [...p.widgets],
    widgetLayout: p.widgetLayout,
    startPage: p.startPage,
    compactMedia: p.compactMedia,
  };
}
export function applyPreset(
  p: IslandPreferences,
  id: PresetId,
): IslandPreferences {
  if (matchesPreset(p, id) && !p.automatic) return p;
  const preset = layoutPresets.find((item) => item.id === id)!;
  const history = [...p.layoutHistory, currentLayout(p)].slice(-8);
  return {
    ...p,
    automatic: false,
    ...preset.layout,
    widgets: [...preset.layout.widgets],
    previousLayout: history.at(-1) ?? null,
    layoutHistory: history,
  };
}
export function restoreLayout(p: IslandPreferences): IslandPreferences {
  const history = p.layoutHistory.length
    ? [...p.layoutHistory]
    : p.previousLayout
      ? [p.previousLayout]
      : [];
  const restored = history.pop();
  return restored
    ? {
        ...p,
        ...restored,
        widgets: [...restored.widgets],
        layoutHistory: history,
        previousLayout: history.at(-1) ?? null,
      }
    : p;
}
export function matchesPreset(p: IslandPreferences, id: PresetId) {
  const preset = layoutPresets.find((item) => item.id === id)!;
  return (
    !p.automatic &&
    p.startPage === preset.layout.startPage &&
    p.compactMedia === preset.layout.compactMedia &&
    p.widgetLayout === preset.layout.widgetLayout &&
    JSON.stringify(p.widgets) === JSON.stringify(preset.layout.widgets)
  );
}
