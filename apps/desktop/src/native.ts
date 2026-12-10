import type { AutostartStatus, EnvironmentReport, UpdatePolicy, AppInfo, CollectionSettings, ObservedProcess, ObservedActivity, GpuObservation, BatteryObservation, SystemObservation, CollectionStatus, StoredObservation, StateInterval, StateIntervals, ArchivePage, ForegroundInfo, FileUsage, DisplayTimeout, AudioDevice, AudioSession, AudioSnapshot, MediaSessions } from "@tracel/timeline/desktop/platformTypes";
export type { AutostartStatus, EnvironmentReport, UpdatePolicy, AppInfo, CollectionSettings, ObservedProcess, ObservedActivity, GpuObservation, BatteryObservation, SystemObservation, CollectionStatus, StoredObservation, StateInterval, StateIntervals, ArchivePage, ForegroundInfo, FileUsage, DisplayTimeout, AudioDevice, AudioSession, AudioSnapshot, MediaSessions } from "@tracel/timeline/desktop/platformTypes";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import type { RangeExport } from "@tracel/timeline";

export const nativeClient = isTauri();
export const readAutostart = () => invoke<AutostartStatus>("autostart_status");
export const setAutostart = (enabled: boolean, replaceExisting = false) =>
  invoke<AutostartStatus>("set_autostart", { enabled, replaceExisting });
export const readQuotaDatabaseSize = () => invoke<number | null>("quota_database_size");
export const openCategoryFolder = () => invoke<void>("open_category_folder");
export type QuotaToolDetection = { installed: boolean; setupIssue: string | null };
export const detectQuotaTools = () => invoke<Record<string, QuotaToolDetection>>("quota_detect_tools");
export const openQuotaToolDocs = (provider: string, usage = false) => invoke<void>("quota_open_tool_docs", { provider, usage });

export const inspectEnvironment = () => invoke<EnvironmentReport>("developer_environment");
export const updatePolicy = (action: "read" | "disable" | "restore") => invoke<UpdatePolicy>("windows_update_policy", { action });
export const openSystemShortcut = (target: string) => invoke<void>("open_system_shortcut", { target });

export function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("app_info");
}

export type TimelineViewRequest = {
  startMs: number;
  endMs: number;
  pixelWidth: number;
  nowMs: number;
  simplifyGpuNames: boolean;
  showSoftwareGpus: boolean;
};

export type TimelineAnalysisRequest = {
  startMs: number;
  endMs: number;
  nowMs: number;
  simplifyGpuNames: boolean;
  showSoftwareGpus: boolean;
};

export type TimelineApp = {
  id: string;
  name: string;
  exe: string;
  executablePath: string | null;
};

export type TimelineGpuTrack = {
  id: string;
  name: string;
};

export type TimelineMetricExtrema = {
  min: number;
  max: number;
};

export type TimelineMetricBucket = {
  startMs: number;
  endMs: number;
  values: Record<string, number>;
  coverageSec?: Record<string, number>;
  extrema?: Record<string, TimelineMetricExtrema>;
};

export type TimelineContextSpan = {
  startMs: number;
  endMs: number;
  kind: string;
  title: string;
  value: string;
};

export type TimelineForegroundBar = {
  id: string;
  startMs: number;
  endMs: number;
  appId: string;
  windowTitle: string;
  windowId?: string;
  processInstanceId?: string;
  contexts: TimelineContextSpan[];
};

export type TimelinePresenceBar = {
  startMs: number;
  endMs: number;
  appId: string;
};

export type TimelineSpan = {
  startMs: number;
  endMs: number;
};

export type TimelineMediaBar = {
  startMs: number;
  endMs: number;
  appId: string;
  title: string;
  artist: string;
  state: "playing" | "paused";
};

export type TimelineMetricMaxima = {
  ramGib: number;
  netMibs: number;
  diskMibs: number;
  gpuMemGib: Record<string, number>;
};

export type TimelineAppAnalysis = {
  id: string;
  name: string;
  exe: string;
  executablePath: string | null;
  foregroundSec: number;
  activeSec: number;
  contexts: TimelineContextSpan[];
};

export type TimelineMetricStats = {
  average: number | null;
  peak: number | null;
  total: number;
  coverage: number;
};

export type TimelineMediaAnalysis = {
  startMs: number;
  endMs: number;
  appId: string;
  title: string;
  artist: string;
  state: "playing" | "paused";
  durationSec: number;
};

export type TimelineAnalysisResponse = {
  apps: TimelineAppAnalysis[];
  metrics: Record<string, TimelineMetricStats>;
  activeSec: number;
  foregroundSec: number;
  afkSec: number;
  switches: number;
  media: TimelineMediaAnalysis[];
};

export type TimelineViewResponse = {
  detailLevel: "raw" | "aggregate";
  maxSampleSpanMs: number;
  firstAtMs: number | null;
  lastAtMs: number | null;
  apps: TimelineApp[];
  gpuTracks: TimelineGpuTrack[];
  hasBattery: boolean;
  hasPower: boolean;
  hasAudioInput: boolean;
  metricMaxima: TimelineMetricMaxima;
  metrics: TimelineMetricBucket[];
  foreground: TimelineForegroundBar[];
  background: TimelinePresenceBar[];
  afk: TimelineSpan[];
  media: TimelineMediaBar[];
  analysis: TimelineAnalysisResponse;
};

export type TimelineOverviewResponse = {
  cpu: { startMs: number; endMs: number; value: number }[];
  firstAtMs: number | null;
  lastAtMs: number | null;
};

export const fetchTimelineView = (request: TimelineViewRequest) =>
  invoke<TimelineViewResponse>("timeline_view", { request });

export const fetchTimelineAnalysis = (request: TimelineAnalysisRequest) =>
  invoke<TimelineAnalysisResponse>("timeline_analysis", { request });

export const fetchTimelineOverview = (startMs: number, endMs: number) =>
  invoke<TimelineOverviewResponse>("timeline_overview", { startMs, endMs });

export const getCollectionStatus = () => invoke<CollectionStatus>("collection_status");
export const setCollectionSettings = (settings: CollectionSettings) => invoke<CollectionStatus>("set_collection_settings", { settings });
export const getSystemHistory = () => invoke<SystemObservation[]>("system_history");
export const setKeepAwake = (enabled: boolean) => invoke<CollectionStatus>("set_keep_awake", { enabled });
export const inspectForeground = () => invoke<ForegroundInfo>("inspect_foreground");

export async function saveRange(payload: RangeExport, title = "Export timeline range"): Promise<"saved" | "cancelled"> {
  const path = await save({
    title,
    defaultPath: "tracel-selection.json",
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (!path) return "cancelled";
  await writeTextFile(path, JSON.stringify(payload, null, 2));
  return "saved";
}

export async function saveQuotaCsv(csv: string): Promise<boolean> {
  const path = await save({ title: "导出额度选区", defaultPath: "tracel-quota.csv", filters: [{ name: "CSV", extensions: ["csv"] }] });
  if (!path) return false;
  await writeTextFile(path, csv);
  return true;
}

export const inspectFileUsers = (path: string) => invoke<FileUsage>("inspect_file_usage", { path });

export const readDisplayTimeout = () => invoke<DisplayTimeout>("read_display_timeout");
export const setDisplayTimeout = (expected: DisplayTimeout, acSeconds: number, dcSeconds: number) => invoke<DisplayTimeout>("set_display_timeout", { expected, acSeconds, dcSeconds });

export const getAudioStatus = () => invoke<AudioSnapshot>("audio_status");
export const setAudioMonitor = (enabled: boolean) => invoke<AudioSnapshot>("set_audio_monitor", { enabled });
export const openSoundSettings = () => invoke<void>("open_sound_settings");
export const openDatabaseFolder = () => invoke<void>("open_database_folder");
export const previewSplash = () => invoke<void>("preview_splash");

export const getMediaSessions = () => invoke<MediaSessions>("media_sessions");
