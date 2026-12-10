import { useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "@tracel/timeline";
import type { Page } from "./Navigation";
import Titlebar from "./Titlebar";
import { nativeClient } from "./native";
import { returnToMain } from "./pageWindows";
import type { useAppearance } from "./useAppearance";
import CalendarPage from "./CalendarPage";
import TasksPage from "./TasksPage";
import WorldTimePage from "./WorldTimePage";
import QuotaPage from "./QuotaPage";
import DataSources from "./DataSources";
import SystemMetrics from "./SystemMetrics";
import Utilities from "./Utilities";
import Settings from "./Settings";
import Audio from "./Audio";
import IslandSettings from "./island/IslandSettings";
import VisualizerPage from "./visualizer/components/VisualizerPage";
import { useQuota } from "./useQuota";
import { useCollection } from "./useCollection";
import { useCategories } from "./useCategories";
import { useAudioMonitor } from "./useAudioMonitor";
import { useMediaSessions } from "./useMediaSessions";

type Appearance = ReturnType<typeof useAppearance>;
type Navigate = (page: Page) => void;

export default function PageWindow({ page, appearance, children }: { page: Page; appearance: Appearance; children?: ReactNode }) {
  const { t } = useI18n();
  const [error, setError] = useState("");
  const navigate: Navigate = target => { void returnToMain(target).catch(error => setError(`${t("Could not return to main window")}: ${String(error)}`)); };
  return <div className={`desktop-ui desktop-page-window desktop-has-page-actions${nativeClient ? " desktop-frameless" : ""}`} style={{ "--ui-scale": appearance.zoom / 100 } as CSSProperties}>
    <Titlebar action="return" onAction={() => navigate(page)} />
    {error && <div className="desktop-notice" role="alert">{error}</div>}
    <div className="desktop-page-window-content">{children ?? <PageContent page={page} appearance={appearance} onNavigate={navigate} />}</div>
  </div>;
}

function PageContent({ page, appearance, onNavigate }: { page: Page; appearance: Appearance; onNavigate: Navigate }) {
  switch (page) {
    case "calendar": return <CalendarPage onOpenTasks={() => onNavigate("tasks")} />;
    case "tasks": return <TasksPage />;
    case "worldtime": return <WorldTimePage />;
    case "quota": return <QuotaWindow onNavigate={onNavigate} />;
    case "metrics": return <MetricsWindow appearance={appearance} onNavigate={onNavigate} />;
    case "utilities": return <UtilitiesWindow />;
    case "settings": return <SettingsWindow appearance={appearance} onNavigate={onNavigate} />;
    case "audio": return <AudioWindow />;
    case "visualizer": return <VisualizerPage />;
    case "island": return <IslandSettings onNavigate={onNavigate} />;
    case "timeline": return null; // The timeline uses DesktopExplorer in App.
  }
}

function QuotaWindow({ onNavigate }: { onNavigate: Navigate }) {
  const quota = useQuota(true, true);
  return <QuotaPage quota={quota} onSources={() => onNavigate("metrics")} />;
}

function MetricsWindow({ appearance, onNavigate }: { appearance: Appearance; onNavigate: Navigate }) {
  const quota = useQuota(true, false);
  const collection = useCollection(true);
  const [tab, setTab] = useState("system");
  const metrics = (group: "system" | "io") => <SystemMetrics group={group} gpuOptions={appearance} status={collection.status} history={collection.history} error={collection.error} onSettings={() => onNavigate("timeline")} />;
  return <DataSources quota={quota} initialTab={tab} onTabChange={setTab} system={metrics("system")} io={metrics("io")} />;
}

function UtilitiesWindow() {
  const collection = useCollection(false);
  return <Utilities status={collection.status} busy={collection.busy} error={collection.error} onAwake={collection.changeAwake} />;
}

function SettingsWindow({ appearance, onNavigate }: { appearance: Appearance; onNavigate: Navigate }) {
  const collection = useCollection(false);
  const categories = useCategories();
  return <Settings categories={categories} status={collection.status} error={collection.error} onTimeline={() => onNavigate("timeline")} zoom={appearance.zoom} onZoom={appearance.setZoom} accent={appearance.accent} onAccent={appearance.setAccent} language={appearance.language} onLanguage={appearance.setLanguage} />;
}

function AudioWindow() {
  const monitor = useAudioMonitor(true);
  const media = useMediaSessions(!!monitor.status?.monitoring);
  return <Audio monitor={monitor} media={media} />;
}
