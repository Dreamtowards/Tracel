import { providerQuota } from "./quotaWidgets";
import type {
  CollectionSettings,
  GpuObservation,
  SystemObservation,
} from "@tracel/timeline/desktop/platformTypes";
import type { QuotaStatus } from "@tracel/quota/local";

export type IslandPage = "media" | "shelf" | "overview" | "quota" | "focus";
export const shaderStyles = [
  "aurora",
  "silk",
  "ember",
  "forest",
  "ocean",
  "nebula",
  "prism",
  "starfield",
] as const;
export type ShaderStyle = (typeof shaderStyles)[number];
export const glassTextures = [
  "frosted",
  "crystal",
  "matte",
  "acrylic",
] as const;
export type GlassTexture = (typeof glassTextures)[number];
export const focusDurations = [15, 25, 45, 60] as const;
export type FocusDurationMinutes = (typeof focusDurations)[number];
export type QuotaProviderId =
  | "codex"
  | "cursor"
  | "antigravity"
  | "qoder"
  | "opencode-go";
export type IslandLayout = {
  automatic?: boolean;
  widgets: WidgetId[];
  widgetLayout: "inline";
  startPage: IslandPage;
  compactMedia: boolean;
};
export type IslandPreferences = {
  dock: "top" | "bottom";
  theme: "midnight" | "cream";
  width: number;
  scale: number;
  padding: number;
  glass: boolean;
  glassTransparency: number;
  glassTexture: GlassTexture;
  glassSheen: number;
  shader: boolean;
  shaderStyle: ShaderStyle;
  showBorder: boolean;
  shaderBlur: number;
  overlayBlur: number;
  widgets: WidgetId[];
  widgetLayout: "inline";
  startPage: IslandPage;
  compactMedia: boolean;
  islandLyrics: boolean;
  compactQuotaLabels: boolean;
  verboseWidgets: boolean;
  widgetClickNavigation: boolean;
  focusMinutes: FocusDurationMinutes;
  spectrumGain: number;
  spectrumSmoothing: number;
  spectrumContrast: number;
  quotaWindows: Partial<Record<QuotaProviderId, string>>;
  automatic: boolean;
  eventHints: boolean;
  avoidFullscreen: boolean;
  previousLayout: IslandLayout | null;
  layoutHistory: IslandLayout[];
};
export const defaultPreferences: IslandPreferences = {
  dock: "top",
  theme: "midnight",
  width: 460,
  scale: 100,
  padding: 18,
  glass: false,
  glassTransparency: 65,
  glassTexture: "frosted",
  glassSheen: 50,
  shader: false,
  shaderStyle: "aurora",
  showBorder: true,
  shaderBlur: 8,
  overlayBlur: 12,
  widgets: [],
  widgetLayout: "inline",
  startPage: "media",
  compactMedia: true,
  islandLyrics: true,
  compactQuotaLabels: false,
  verboseWidgets: true,
  widgetClickNavigation: true,
  focusMinutes: 25,
  spectrumGain: 100,
  spectrumSmoothing: 0,
  spectrumContrast: 2,
  quotaWindows: {},
  automatic: true,
  eventHints: true,
  avoidFullscreen: true,
  previousLayout: null,
  layoutHistory: [],
};
export const preferencesKey = "tracel.island.preferences.v1";
export type IslandSnapshot = {
  microphone?: { apps: string[]; available: boolean };
  collection: {
    settings: CollectionSettings;
    latest: SystemObservation | null;
  };
  quota: QuotaStatus;
};

function parsePage(value: unknown): IslandPage {
  return value === "shelf" ||
    value === "overview" ||
    value === "quota" ||
    value === "focus"
    ? value
    : "media";
}

function parseShaderStyle(value: unknown): ShaderStyle {
  return typeof value === "string" &&
    (shaderStyles as readonly string[]).includes(value)
    ? (value as ShaderStyle)
    : defaultPreferences.shaderStyle;
}

function parseGlassTexture(value: unknown): GlassTexture {
  return typeof value === "string" &&
    (glassTextures as readonly string[]).includes(value)
    ? (value as GlassTexture)
    : defaultPreferences.glassTexture;
}

function parseFocusMinutes(value: unknown): FocusDurationMinutes {
  return value === 15 || value === 25 || value === 45 || value === 60
    ? value
    : defaultPreferences.focusMinutes;
}
function parseWindows(
  value: unknown,
): Partial<Record<QuotaProviderId, string>> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([provider, id]) =>
        ["codex", "cursor", "antigravity", "qoder", "opencode-go"].includes(
          provider,
        ) &&
        typeof id === "string" &&
        id.length <= 256,
    ),
  );
}
function parseLayout(value: unknown): IslandLayout | null {
  if (
    !value ||
    typeof value !== "object" ||
    !Array.isArray((value as IslandLayout).widgets)
  )
    return null;
  const layout = value as IslandLayout;
  return {
    widgets: [
      ...new Set(layout.widgets.filter((id) => parseWidgetId(id) !== null)),
    ].slice(0, 32),
    widgetLayout: "inline",
    startPage: parsePage(layout.startPage),
    compactMedia: layout.compactMedia !== false,
    automatic: layout.automatic === true,
  };
}
export function parsePreferences(raw: string | null): IslandPreferences {
  try {
    const value = JSON.parse(raw ?? "null");
    const history = (
      Array.isArray(value?.layoutHistory)
        ? value.layoutHistory
        : [value?.previousLayout]
    )
      .map(parseLayout)
      .filter(
        (layout: IslandLayout | null): layout is IslandLayout =>
          layout !== null,
      )
      .slice(-8);
    return {
      dock: value?.dock === "bottom" ? "bottom" : "top",
      theme: value?.theme === "cream" ? "cream" : "midnight",
      width: islandSize(value?.width, undefined).width,
      scale: boundedRange(
        value?.scale,
        75,
        150,
        defaultPreferences.scale,
      ),
      padding: defaultPreferences.padding,
      glass: value?.glass === true,
      glassTransparency: boundedRange(
        value?.glassTransparency,
        15,
        90,
        defaultPreferences.glassTransparency,
      ),
      glassTexture: parseGlassTexture(value?.glassTexture),
      glassSheen: boundedRange(
        value?.glassSheen,
        0,
        100,
        defaultPreferences.glassSheen,
      ),
      shader: value?.shader === true,
      shaderStyle: parseShaderStyle(value?.shaderStyle),
      showBorder: value?.showBorder !== false,
      shaderBlur: boundedBlur(value?.shaderBlur, defaultPreferences.shaderBlur),
      overlayBlur: boundedBlur(
        value?.overlayBlur,
        defaultPreferences.overlayBlur,
      ),
      widgets: Array.isArray(value?.widgets)
        ? ([
            ...new Set(
              value.widgets.filter(
                (id: unknown): id is WidgetId => parseWidgetId(id) !== null,
              ),
            ),
          ] as WidgetId[])
        : [],
      widgetLayout: "inline",
      startPage: parsePage(value?.startPage),
      compactMedia: value?.compactMedia !== false,
      islandLyrics: value?.islandLyrics !== false,
      compactQuotaLabels: value?.compactQuotaLabels === true,
      verboseWidgets: value?.verboseWidgets !== false,
      widgetClickNavigation: value?.widgetClickNavigation !== false,
      focusMinutes: parseFocusMinutes(value?.focusMinutes),
      spectrumGain: boundedRange(
        value?.spectrumGain,
        50,
        200,
        defaultPreferences.spectrumGain,
      ),
      spectrumSmoothing: boundedRange(
        value?.spectrumSmoothing,
        0,
        85,
        defaultPreferences.spectrumSmoothing,
      ),
      spectrumContrast: boundedRange(
        value?.spectrumContrast,
        0.6,
        2,
        defaultPreferences.spectrumContrast,
        10,
      ),
      quotaWindows: parseWindows(value?.quotaWindows),
      automatic: value?.automatic !== false,
      eventHints: value?.eventHints !== false,
      avoidFullscreen: value?.avoidFullscreen !== false,
      previousLayout: history.at(-1) ?? null,
      layoutHistory: history,
    };
  } catch {
    return { ...defaultPreferences };
  }
}

export function islandSize(width: unknown, height: unknown) {
  return {
    width:
      typeof width === "number" && Number.isFinite(width)
        ? Math.round(Math.max(340, Math.min(800, width)))
        : defaultPreferences.width,
    height:
      typeof height === "number" && Number.isFinite(height)
        ? Math.round(Math.max(260, Math.min(600, height)))
        : 320,
  };
}

export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const widgetIds = [
  "cpu",
  "gpu",
  "memory",
  "networkDown",
  "networkUp",
  "diskRead",
  "diskWrite",
  "battery",
  "quota",
  "quota:codex",
  "quota:cursor",
  "quota:antigravity",
  "quota:qoder",
  "quota:opencode-go",
] as const;
export type WidgetId = (typeof widgetIds)[number];
export const widgetMime = "application/x-tracel-island-widget";
export const widgetLabels: Record<WidgetId, string> = {
  cpu: "CPU",
  gpu: "GPU",
  memory: "RAM",
  networkDown: "网络下行",
  networkUp: "网络上行",
  diskRead: "磁盘读取",
  diskWrite: "磁盘写入",
  battery: "电量",
  quota: "Quota",
  "quota:codex": "Codex",
  "quota:cursor": "Cursor",
  "quota:antigravity": "Antigravity",
  "quota:qoder": "Qoder",
  "quota:opencode-go": "OpenCode Go",
};

export type WidgetGroupId =
  | "cpu"
  | "gpu"
  | "memory"
  | "network"
  | "disk"
  | "battery"
  | "quota"
  | `quota:${QuotaProviderId}`;
export type WidgetGroup = {
  id: WidgetGroupId;
  widgets: WidgetId[];
  dragId: WidgetId;
};

export function groupMembers(id: WidgetId): WidgetId[] {
  return id === "networkUp" || id === "networkDown"
    ? ["networkUp", "networkDown"]
    : id === "diskWrite" || id === "diskRead"
      ? ["diskWrite", "diskRead"]
      : [id];
}

/** Pair related I/O values without changing saved identities or their selection. */
export function groupedWidgets(widgets: readonly WidgetId[]): WidgetGroup[] {
  const groups: WidgetGroup[] = [];
  for (const widget of widgets) {
    const id: WidgetGroupId =
      widget === "networkUp" || widget === "networkDown"
        ? "network"
        : widget === "diskWrite" || widget === "diskRead"
          ? "disk"
          : widget;
    if (groups.some((group) => group.id === id)) continue;
    groups.push({
      id,
      widgets: groupMembers(widget).filter((member) =>
        widgets.includes(member),
      ),
      dragId: widget,
    });
  }
  return groups;
}

export function reorderWidgetGroup(
  widgets: WidgetId[],
  id: WidgetId,
  before?: WidgetId,
): WidgetId[] {
  const members = groupMembers(id);
  const selected = widgets.filter((widget) => members.includes(widget));
  if (!selected.length || (before && members.includes(before))) return widgets;
  const next = widgets.filter((widget) => !members.includes(widget));
  const targets = before ? groupMembers(before) : [];
  const index = next.findIndex((widget) => targets.includes(widget));
  next.splice(index < 0 ? next.length : index, 0, ...selected);
  return next;
}
export function parseWidgetId(value: unknown): WidgetId | null {
  return typeof value === "string" &&
    (widgetIds as readonly string[]).includes(value)
    ? (value as WidgetId)
    : null;
}
function boundedBlur(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.max(0, Math.min(32, value)))
    : fallback;
}
function boundedRange(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
  scale = 1,
) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.max(min, Math.min(max, value)) * scale) / scale
    : fallback;
}

export function glassTintAlpha(
  theme: "midnight" | "cream",
  transparency: number,
): number {
  const ratio = Math.max(0.15, Math.min(0.9, transparency / 100));
  if (theme === "cream") {
    return Number(Math.min(0.92, Math.max(0.16, (1 - ratio) * 0.95 + 0.12)).toFixed(3));
  }
  return Number(Math.min(0.88, Math.max(0.08, (1 - ratio) * 0.92)).toFixed(3));
}

export function widgetValue(
  id: WidgetId,
  snapshot: IslandSnapshot | null,
  now: number,
  preferences?: IslandPreferences,
) {
  if (id.startsWith("quota:")) {
    const provider = id.slice(6) as QuotaProviderId;
    const detail = providerQuota(
      snapshot?.quota,
      provider,
      preferences?.quotaWindows[provider],
      now,
    );
    return detail
      ? `${detail.stale ? "上次 " : ""}${percent(100 - detail.remaining)}`
      : "—";
  }
  if (id === "quota") {
    const summary = quotaSummary(snapshot?.quota, now);
    return summary
      ? `${summary.stale ? "上次 " : ""}已用 ${percent(100 - summary.remaining)}`
      : "—";
  }
  if (id === "battery") {
    const battery = batteryStatus(snapshot, now);
    return battery
      ? battery.present === false
        ? "无电池"
        : `${battery.charging ? "充电 " : battery.pluggedIn ? "接电 " : ""}${percent(battery.percent)}`
      : "—";
  }
  const sample = currentSample(snapshot, now),
    settings = snapshot?.collection.settings;
  if (!sample || !settings) return "—";
  switch (id) {
    case "cpu":
      return settings.cpu ? percent(sample.cpuPercent) : "—";
    case "gpu": {
      const values =
        sample.gpus
          ?.map((gpu) => gpu.utilizationPercent)
          .filter(
            (value): value is number =>
              value != null &&
              Number.isFinite(value) &&
              value >= 0 &&
              value <= 100,
          ) ?? [];
      return settings.gpu && values.length ? percent(Math.max(...values)) : "—";
    }
    case "memory":
      return settings.ram &&
        sample.memoryUsedBytes != null &&
        Number.isFinite(sample.memoryUsedBytes) &&
        sample.memoryUsedBytes >= 0 &&
        sample.memoryTotalBytes != null &&
        Number.isFinite(sample.memoryTotalBytes) &&
        sample.memoryTotalBytes > 0
        ? percent((100 * sample.memoryUsedBytes) / sample.memoryTotalBytes)
        : "—";
    case "networkDown":
      return settings.network
        ? byteRate(sample.networkReceiveBytesPerSecond)
        : "—";
    case "networkUp":
      return settings.network
        ? byteRate(sample.networkSendBytesPerSecond)
        : "—";
    case "diskRead":
      return settings.disk ? byteRate(sample.diskReadBytesPerSecond) : "—";
    case "diskWrite":
      return settings.disk ? byteRate(sample.diskWriteBytesPerSecond) : "—";
    default:
      return "—";
  }
}

export function reorderWidget(
  widgets: WidgetId[],
  id: WidgetId,
  before: WidgetId,
): WidgetId[] {
  if (id === before || !widgets.includes(id) || !widgets.includes(before))
    return widgets;
  const next = widgets.filter((widget) => widget !== id);
  next.splice(next.indexOf(before), 0, id);
  return next;
}

export function currentSample(snapshot: IslandSnapshot | null, now: number) {
  const sample = snapshot?.collection.latest;
  return snapshot?.collection.settings.enabled &&
    sample &&
    now >= sample.capturedAtMs &&
    now - sample.capturedAtMs <= 8_000
    ? sample
    : null;
}

export function percent(value: number | null | undefined) {
  return value != null && Number.isFinite(value) && value >= 0 && value <= 100
    ? `${Math.round(value)}%`
    : "—";
}

export function compactGigabytes(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes === 0) return "0G";
  const gb = 1024 ** 3;
  const mb = 1024 ** 2;
  if (bytes >= 100 * gb) return `${Math.round(bytes / gb)}G`;
  if (bytes >= gb) return `${Number((bytes / gb).toFixed(1))}G`;
  if (bytes >= mb) return `${Math.round(bytes / mb)}M`;
  return "<1M";
}

export function primaryGpu(
  gpus: SystemObservation["gpus"],
): GpuObservation | null {
  if (!gpus?.length) return null;
  return gpus.reduce<GpuObservation | null>((best, item) => {
    if (!best) return item;
    const bestDed = best.dedicatedUsedBytes ?? -1;
    const itemDed = item.dedicatedUsedBytes ?? -1;
    if (itemDed !== bestDed) return itemDed > bestDed ? item : best;
    return (item.utilizationPercent ?? -1) > (best.utilizationPercent ?? -1)
      ? item
      : best;
  }, null);
}

export function widgetDetail(
  id: WidgetId,
  snapshot: IslandSnapshot | null,
  now: number,
  preferences?: IslandPreferences,
): string | null {
  if (preferences?.verboseWidgets === false) return null;
  const sample = currentSample(snapshot, now);
  const settings = snapshot?.collection.settings;
  if (!sample || !settings) return null;
  switch (id) {
    case "cpu":
      return null;
    case "memory":
      return settings.ram &&
        sample.memoryUsedBytes != null &&
        Number.isFinite(sample.memoryUsedBytes) &&
        sample.memoryUsedBytes >= 0 &&
        sample.memoryTotalBytes != null &&
        Number.isFinite(sample.memoryTotalBytes) &&
        sample.memoryTotalBytes > 0
        ? compactGigabytes(sample.memoryUsedBytes)
        : null;
    case "gpu": {
      if (!settings.gpu) return null;
      const gpu = primaryGpu(sample.gpus);
      if (!gpu) return null;
      const bytes =
        gpu.dedicatedUsedBytes != null && gpu.dedicatedUsedBytes > 0
          ? gpu.dedicatedUsedBytes
          : (gpu.sharedUsedBytes ?? gpu.dedicatedUsedBytes);
      return compactGigabytes(bytes);
    }
    default:
      return null;
  }
}

export function byteRate(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value < 0) return "—";
  if (value < 1024) return `${Math.round(value)} B/s`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB/s`;
  return `${(value / 1024 / 1024).toFixed(1)} MB/s`;
}

export function combinedIoRate(
  kind: "network" | "disk",
  snapshot: IslandSnapshot | null,
  now: number,
): string {
  const sample = currentSample(snapshot, now);
  const settings = snapshot?.collection.settings;
  if (!sample || !settings) return "—";
  if (kind === "network" && !settings.network) return "—";
  if (kind === "disk" && !settings.disk) return "—";
  const a =
    kind === "network"
      ? sample.networkSendBytesPerSecond
      : sample.diskReadBytesPerSecond;
  const b =
    kind === "network"
      ? sample.networkReceiveBytesPerSecond
      : sample.diskWriteBytesPerSecond;
  const aOk = a != null && Number.isFinite(a) && a >= 0;
  const bOk = b != null && Number.isFinite(b) && b >= 0;
  if (!aOk && !bOk) return "—";
  return byteRate((aOk ? a : 0) + (bOk ? b : 0));
}

export function focusRemaining(deadline: number | null, now: number) {
  return deadline === null
    ? 0
    : Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function timerLabel(seconds: number) {
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export function focusCompactMinutes(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0m";
  return `${Math.ceil(seconds / 60)}m`;
}

export function quotaCards(
  status: QuotaStatus | undefined,
  now: number,
  limit = 4,
) {
  return (status?.latest ?? [])
    .filter((item) => status?.enabled.includes(item.provider))
    .flatMap((item) => {
      const reading =
        item.reading ?? status?.previousReadings[item.provider]?.reading;
      const at = item.reading
        ? item.at
        : status?.previousReadings[item.provider]?.at;
      return (reading?.windows ?? []).map((window) => ({
        key: `${item.provider}:${window.id}`,
        provider: item.provider,
        name: window.name,
        remaining: window.remaining,
        stale:
          !!item.error ||
          at == null ||
          !Number.isFinite(at) ||
          at > now ||
          now - at > 600_000,
      }));
    })
    .slice(0, limit);
}

export function batteryStatus(snapshot: IslandSnapshot | null, now: number) {
  if (!snapshot?.collection.settings.battery) return null;
  return currentSample(snapshot, now)?.battery ?? null;
}
export function quotaSummary(status: QuotaStatus | undefined, now: number) {
  const candidates = quotaCards(status, now, Infinity).filter(
    (card) => percent(card.remaining) !== "—",
  );
  const live = candidates.filter((card) => !card.stale);
  return (
    (live.length ? live : candidates).sort(
      (a, b) => a.remaining - b.remaining,
    )[0] ?? null
  );
}
export function islandNotices(snapshot: IslandSnapshot | null, now: number) {
  const notices: { id: string; text: string; page: "overview" | "quota" }[] =
    [];
  const battery = batteryStatus(snapshot, now);
  if (
    battery?.present === true &&
    battery.pluggedIn === false &&
    battery.charging !== true &&
    percent(battery.percent) !== "—" &&
    battery.percent! <= 20
  )
    notices.push({
      id: "battery",
      text: `电量 ${percent(battery.percent)}`,
      page: "overview",
    });
  const quota = quotaSummary(snapshot?.quota, now);
  if (quota && !quota.stale && quota.remaining <= 10)
    notices.push({
      id: "quota",
      text: `${quota.provider} · ${quota.name} 剩余 ${percent(quota.remaining)}`,
      page: "quota",
    });
  return notices;
}

export function compactIslandWidth(options: {
  transient: boolean;
  attached: boolean;
  compactMusic: boolean;
  hasLyrics: boolean;
  stackedWidgets: boolean;
  hasWidgets: boolean;
  clockWidth: number;
  widgetsWidth: number;
  musicContentWidth: number;
  micVisible: boolean;
  badgeVisible: boolean;
  focusVisible?: boolean;
}): number {
  if (options.transient) return 320;
  const paddingX = options.attached ? 48 : 28;
  const extrasWidth =
    (options.micVisible ? 30 : 0) +
    (options.badgeVisible ? 24 : 0) +
    (options.focusVisible ? 58 : 0);

  if (options.compactMusic) {
    const minMusic = options.hasLyrics ? 210 : 192;
    const maxMusic = options.hasLyrics ? 286 : 254;
    const boundedMusic = Math.max(
      minMusic,
      Math.min(maxMusic, Math.ceil(options.musicContentWidth)),
    );
    const widgetsPart =
      options.hasWidgets && !options.stackedWidgets && options.widgetsWidth > 0
        ? 12 + Math.ceil(options.widgetsWidth)
        : 0;
    return Math.min(760, paddingX + boundedMusic + widgetsPart + extrasWidth);
  }

  if (options.hasWidgets && options.stackedWidgets) {
    const inner = Math.max(
      Math.ceil(options.clockWidth) + extrasWidth,
      Math.ceil(options.widgetsWidth),
    );
    return Math.min(760, Math.max(112, paddingX + inner));
  }

  const clock = Math.max(42, Math.ceil(options.clockWidth));
  const widgetsPart =
    options.hasWidgets && options.widgetsWidth > 0
      ? 10 + Math.ceil(options.widgetsWidth)
      : 0;
  return Math.min(
    760,
    Math.max(88, paddingX + clock + widgetsPart + extrasWidth),
  );
}
