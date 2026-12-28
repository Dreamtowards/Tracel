import { DesktopExplorer, useDesktopTheme } from "@tracel/timeline/desktop";
import { PlatformProvider } from "@tracel/timeline/desktop/platform";
import { desktopPlatform } from "./platform";
import CollectionMenu from "./CollectionMenu";
import { X } from "lucide-react";
import { I18nProvider, useI18n } from "@tracel/timeline";
import { desktopZh } from "./messages.zh";
import { Button } from "./components/ui/Button";
import { Component, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { type RangeExport } from "@tracel/timeline";
import { demoProvider } from "@tracel/timeline/mock";
import { getAppInfo, nativeClient, saveRange, type AppInfo } from "./native";
import Utilities from "./Utilities";
import Settings from "./Settings";
import SystemMetrics from "./SystemMetrics";
import CalendarPage from "./CalendarPage";
import TasksPage from "./TasksPage";
import { useViewerTimeZone } from "@tracel/calendar/display-time-zone";
import WorldTimePage from "./WorldTimePage";
import QuotaPage from "./QuotaPage";
import DataSources from "./DataSources";
import { useQuota } from "./useQuota";
import Audio from "./Audio";
import ApplicationIcon from "./ApplicationIcon";
import { useAudioMonitor } from "./useAudioMonitor";
import { useMediaSessions } from "./useMediaSessions";
import { useRecordedTimeline } from "./useRecordedTimeline";
import { useCollection } from "./useCollection";
import { useCategories } from "./useCategories";
import { useAppearance } from "./useAppearance";
import Navigation, { type Page } from "./Navigation";
import Titlebar from "./Titlebar";
import IslandSettings from "./island/IslandSettings";
import VisualizerPage from "./visualizer/components/VisualizerPage";
import { listen } from "@tauri-apps/api/event";
import PageWindow from "./PageWindow";
import { isPage, windowPage } from "./pageWindowModel";
import { listenForPageNavigation, openPageWindow } from "./pageWindows";

class ClientBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <Recovery />;
    return this.props.children;
  }
}
function Recovery() {
  const { t } = useI18n();
  return (
      <main className="desktop-recovery">
        <h1>{t("Let’s reopen your timeline.")}</h1>
        <p>{t("The view could not be displayed. Your exported files are unaffected.")}</p>
        <Button onClick={() => window.location.reload()}>{t("Reload client")}</Button>
      </main>
    );
}

export default function App() {
  const appearance = useAppearance();
  useDesktopTheme(appearance.accent, appearance.zoom, appearance.language);
  const [detachedPage] = useState(() => windowPage(window.location.search));
  return <PlatformProvider value={desktopPlatform}><I18nProvider locale={appearance.language} messages={desktopZh}>{detachedPage
    ? <ClientBoundary><PageWindow page={detachedPage} appearance={appearance}>{detachedPage === "timeline" ? <DesktopApp appearance={appearance} detached /> : undefined}</PageWindow></ClientBoundary>
    : <DesktopApp appearance={appearance} />}</I18nProvider></PlatformProvider>;
}
const mainPageStorageKey = "desktop.main-page";
function readSavedMainPage(): Page {
  try {
    const saved = localStorage.getItem(mainPageStorageKey);
    return isPage(saved) ? saved : "timeline";
  } catch {
    return "timeline";
  }
}

function DesktopApp({ appearance, detached = false }: { appearance: ReturnType<typeof useAppearance>; detached?: boolean }) {
  const { t } = useI18n();
  const [page, setPage] = useState<Page>(() => (detached ? "timeline" : readSavedMainPage()));
  useEffect(() => {
    if (detached) return;
    try { localStorage.setItem(mainPageStorageKey, page); }
    catch { /* Optional preference storage. */ }
  }, [detached, page]);
  useEffect(() => {
    if (detached) return;
    let active = true;
    const listener = listenForPageNavigation(page => { if (active) setPage(page); });
    return () => { active = false; void listener.then(stop => stop()); };
  }, [detached]);
  useEffect(() => {
    if (!nativeClient || detached) return;
    let active = true;
    const listener = listen<string>("island:navigate", event => {
      if (active && ["timeline", "calendar", "tasks", "worldtime", "quota", "metrics", "island", "visualizer"].includes(event.payload)) setPage(event.payload as Page);
    });
    return () => { active = false; void listener.then(unlisten => unlisten()); };
  }, [detached]);
  const ui = useRef<HTMLDivElement>(null);
  useEffect(() => { ui.current?.querySelector(".tx-main")?.scrollTo(0, 0); }, [page]);
  const quota = useQuota(page === "quota" || page === "metrics", page === "quota");
  const [sourcesTab,setSourcesTab] = useState("system");
  const collection = useCollection(page === "metrics");
  const liveGpu = collection.status?.settings.enabled && collection.status.settings.gpu ? collection.status.latest : null;
  const audio = useAudioMonitor(page === "audio");
  const media = useMediaSessions(page === "audio" && !!audio.status?.monitoring);
  const categories = useCategories();
  const { viewerTz } = useViewerTimeZone();
  const timeline = useRecordedTimeline(page === "timeline", viewerTz, appearance);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [infoError, setInfoError] = useState(false);
  const [notice, setNotice] = useState("");
  const about = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!nativeClient) return;
    let active = true;
    getAppInfo().then((result) => { if (active) setInfo(result); })
      .catch(() => { if (active) setInfoError(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const exportRange = async (payload: RangeExport) => {
    setNotice("");
    const outcome = await saveRange(payload, t("Export timeline range"));
    setNotice(outcome === "saved" ? "Timeline range saved to your chosen file." : "Export cancelled. No file was written.");
  };
  return (
    <div ref={ui} className={`desktop-ui${!detached ? ` desktop-has-page-actions${nativeClient ? " desktop-frameless" : ""}` : " desktop-detached-timeline"}`} style={{ "--ui-scale": appearance.zoom / 100 } as CSSProperties}>
      {!detached && <Titlebar action="open" onAction={() => { void openPageWindow(page).catch(error => setNotice(`${t("Could not open window")}: ${String(error)}`)); }} />}
      <ClientBoundary>
      <DesktopExplorer
        hiddenSources={nativeClient ? appearance.hiddenSources : undefined}
        liveGpu={nativeClient ? liveGpu : undefined}
        accent={appearance.accent}
        provider={demoProvider}
        categories={categories.config}
        renderTrackHeaders={nativeClient ? (headers) => <CollectionMenu hiddenSources={appearance.hiddenSources} onHiddenSourcesChange={appearance.setHiddenSources} simplifyGpuNames={appearance.simplifyGpuNames} showSoftwareGpus={appearance.showSoftwareGpus} onSimplifyGpuNames={appearance.setSimplifyGpuNames} onShowSoftwareGpus={appearance.setShowSoftwareGpus} status={collection.status} busy={collection.busy} onSettings={collection.changeSettings}>{headers}</CollectionMenu> : undefined}
        renderAppIcon={nativeClient ? (app, fallback) => <ApplicationIcon executable={app.executablePath ?? app.exe} fallback={fallback} /> : undefined}
        capture={nativeClient ? timeline.capture : undefined}
        history={nativeClient ? timeline.history : undefined}
        calendar={nativeClient ? timeline.calendar : undefined}
        timeZone={nativeClient ? viewerTz : undefined}
        dataError={nativeClient ? (collection.error || timeline.error || (collection.status?.storageError ? `${t("Storage unavailable:")} ${collection.status.storageError}` : "")) : undefined}
        homeHref="/"
        localDataLabel={t("All data stays on this device")}
        machineLabel={info ? `${info.deviceName} / ${info.platform === "windows" ? "Windows" : info.platform}` : t(nativeClient ? "This device" : "Desktop preview")}
        onExport={nativeClient ? exportRange : undefined}
        onShowTimeline={() => setPage("timeline")}
        captureLabel={t(nativeClient ? "Recorded metrics" : "Demo capture")}
        navigation={detached ? <></> : <Navigation page={page} expanded={appearance.expanded} width={appearance.navigationWidth} onWidth={appearance.setNavigationWidth} onToggle={appearance.toggleNavigation} onNavigate={setPage} onAbout={() => about.current?.showModal()} onOpenWindow={target => { void openPageWindow(target).catch(error => setNotice(`${t("Could not open window")}: ${String(error)}`)); }} />}
        pageContent={page === "calendar" ? <CalendarPage onOpenTasks={() => setPage("tasks")} /> : page === "tasks" ? <TasksPage /> : page === "worldtime" ? <WorldTimePage /> : page === "island" ? <IslandSettings onNavigate={setPage} /> : page === "visualizer" ? <VisualizerPage /> : page === "quota" ? <QuotaPage quota={quota} onSources={() => { setSourcesTab("ai"); setPage("metrics"); }} /> : page === "audio" ? <Audio monitor={audio} media={media} /> : page === "settings" ? <Settings categories={categories} status={collection.status} error={collection.error} onTimeline={() => setPage("timeline")} zoom={appearance.zoom} onZoom={appearance.setZoom} accent={appearance.accent} onAccent={appearance.setAccent} language={appearance.language} onLanguage={appearance.setLanguage} /> : page === "utilities" ? <Utilities status={collection.status} busy={collection.busy} error={collection.error} onAwake={collection.changeAwake} /> : page === "metrics" ? <DataSources quota={quota} initialTab={sourcesTab} onTabChange={setSourcesTab} system={<SystemMetrics group="system" gpuOptions={appearance} status={collection.status} history={collection.history} error={collection.error} onSettings={() => { setPage("timeline"); setNotice("Right-click track headers to configure collection"); }} />} io={<SystemMetrics group="io" gpuOptions={appearance} status={collection.status} history={collection.history} error={collection.error} onSettings={() => { setPage("timeline"); setNotice("Right-click track headers to configure collection"); }} />} /> : undefined}
      />
      <div className="desktop-notice" role="status" aria-live="polite">{t(notice)}</div>
      <dialog ref={about} className="desktop-about" onClick={(event) => { if (event.target === event.currentTarget) about.current?.close(); }}>
        <div className="desktop-about-heading"><h1>Tracel Activity</h1><Button aria-label={t("Close about client")} onClick={() => about.current?.close()}><X size={16} /></Button></div>
        <dl>
          <div><dt>{t("Client")}</dt><dd>{t(nativeClient ? "Windows desktop" : "Browser preview")}{info ? ` · ${info.version}` : ""}</dd></div>
          <div><dt>{t("Device")}</dt><dd>{info?.deviceName ?? t("This device")}</dd></div>
          <div><dt>{t("Timeline")}</dt><dd>{t(nativeClient ? "Local SQLite history" : "Demo · October 8–14, 2026")}</dd></div>
        </dl>
        <p className="desktop-about-detail">{t("Measurements stay on this device. Closing Tracel stops collection and releases sleep prevention.")}</p>
        {infoError && <p role="status">{t("Device information is unavailable. The demo remains available.")}</p>}
        <form method="dialog"><Button type="submit" variant="secondary" autoFocus>{t("Close")}</Button></form>
      </dialog>
      </ClientBoundary>
    </div>
  );
}
