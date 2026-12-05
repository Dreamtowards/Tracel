import { useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { useI18n } from "@tracel/timeline";
import type { Page } from "./Navigation";
import { pageTitles } from "./pageWindowModel";
import { returnToMain } from "./pageWindows";
import type { useAppearance } from "./useAppearance";
import CalendarPage from "./CalendarPage";
import QuotaPage from "./QuotaPage";
import DataSources from "./DataSources";
import SystemMetrics from "./SystemMetrics";
import Utilities from "./Utilities";
import Settings from "./Settings";
import Audio from "./Audio";
import IslandSettings from "./island/IslandSettings";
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
  return <div className="desktop-ui desktop-page-window" style={{ "--ui-scale": appearance.zoom / 100 } as CSSProperties}>
    <header className="desktop-page-window-header"><strong>{t(pageTitles[page])}</strong><button type="button" onClick={() => navigate(page)}><ArrowLeft size={15} />{t("Back to main window")}</button></header>
    {error && <p className="desktop-page-window-error" role="alert">{error}</p>}
    <div className="desktop-page-window-content">{children ?? <PageContent page={page} appearance={appearance} onNavigate={navigate} />}</div>
  </div>;
}

function PageContent({ page, appearance, onNavigate }: { page: Page; appearance: Appearance; onNavigate: Navigate }) {
  switch (page) {
    case "calendar": return <CalendarPage />;
    case "quota": return <QuotaWindow onNavigate={onNavigate} />;
    case "metrics": return <MetricsWindow appearance={appearance} onNavigate={onNavigate} />;
    case "utilities": return <UtilitiesWindow />;
    case "settings": return <SettingsWindow appearance={appearance} onNavigate={onNavigate} />;
    case "audio": return <AudioWindow />;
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
