import { useI18n } from "@tracel/timeline";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  PanelLeft,
  Plus,
  RefreshCw,
} from "lucide-react";
import type { CalendarAccount, SyncSummary } from "./model";
import { getIsoWeekNumber, parseDateKey } from "./time";

export type CalendarViewMode = "week" | "day";

function formatPeriodTitle(
  view: CalendarViewMode,
  visibleDateKeys: readonly string[],
  anchorDateKey: string,
  locale: string,
): string {
  const intlLocale = locale.startsWith("zh") ? "zh-CN" : "en-US";
  if (view === "day") {
    const p = parseDateKey(anchorDateKey);
    const dt = new Date(Date.UTC(p.year, p.month - 1, p.day, 12));
    return new Intl.DateTimeFormat(intlLocale, {
      timeZone: "UTC",
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "short",
    }).format(dt);
  }
  const first = parseDateKey(visibleDateKeys[0] ?? anchorDateKey);
  const last = parseDateKey(visibleDateKeys[visibleDateKeys.length - 1] ?? anchorDateKey);
  const weekNum = getIsoWeekNumber(visibleDateKeys[0] ?? anchorDateKey);
  const firstDt = new Date(Date.UTC(first.year, first.month - 1, first.day, 12));
  const lastDt = new Date(Date.UTC(last.year, last.month - 1, last.day, 12));
  if (locale.startsWith("zh")) {
    const startYm = `${first.year}年${first.month}月`;
    const endYm =
      first.year === last.year
        ? first.month === last.month
          ? ""
          : `–${last.month}月`
        : `–${last.year}年${last.month}月`;
    return `${startYm}${endYm} · 第${weekNum}周`;
  }
  const startLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    year: first.year === last.year ? undefined : "numeric",
  }).format(firstDt);
  const endLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: first.month === last.month ? undefined : "short",
    year: "numeric",
  }).format(lastDt);
  const rangeLabel =
    first.year === last.year && first.month === last.month
      ? endLabel
      : `${startLabel} – ${endLabel}`;
  return `${rangeLabel} · W${weekNum}`;
}

export function CalendarToolbar({
  view,
  onViewChange,
  anchorDateKey,
  visibleDateKeys,
  sidebarOpen,
  onToggleSidebar,
  onPrev,
  onNext,
  onToday,
  onNewEvent,
  onSyncNow,
  onOpenConflicts,
  onOpenGoogleConnect,
  accounts,
  sync,
  isOnline,
}: {
  view: CalendarViewMode;
  onViewChange: (view: CalendarViewMode) => void;
  anchorDateKey: string;
  visibleDateKeys: readonly string[];
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  onNewEvent: () => void;
  onSyncNow: () => void;
  onOpenConflicts: () => void;
  onOpenGoogleConnect: () => void;
  accounts: readonly CalendarAccount[];
  sync: SyncSummary;
  isOnline: boolean;
}) {
  const { t, locale } = useI18n();
  const remoteAccounts = accounts.filter((a) => a.provider !== "local");
  const hasRemote = remoteAccounts.length > 0;
  const needsReauth = remoteAccounts.some((a) => a.status === "reauth_required");
  const title = formatPeriodTitle(view, visibleDateKeys, anchorDateKey, locale);

  return (
    <header className="cal-toolbar" data-tauri-drag-region>
      <div className="cal-toolbar-left">
        <Button
          variant="ghost"
          className={`cal-icon-btn${sidebarOpen ? " active" : ""}`}
          title={t("Toggle sidebar")}
          aria-label={t("Toggle sidebar")}
          aria-pressed={sidebarOpen}
          onClick={onToggleSidebar}
        >
          <PanelLeft size={16} />
        </Button>

        <div className="cal-nav-group">
          <Button
            variant="ghost"
            className="cal-icon-btn"
            title={t("Previous period")}
            aria-label={t("Previous period")}
            onClick={onPrev}
          >
            <ChevronLeft size={15} />
          </Button>
          <Button variant="secondary" className="cal-today-btn" onClick={onToday}>
            {t("Today")}
          </Button>
          <Button
            variant="ghost"
            className="cal-icon-btn"
            title={t("Next period")}
            aria-label={t("Next period")}
            onClick={onNext}
          >
            <ChevronRight size={15} />
          </Button>
        </div>

        <h1 className="cal-period-title">{title}</h1>
      </div>

      <div className="cal-toolbar-right">
        {sync.conflictCount > 0 && (
          <button
            type="button"
            className="cal-status-chip conflict"
            onClick={onOpenConflicts}
            title={t("Sync conflicts")}
          >
            <AlertTriangle size={13} />
            <span>{t("{count} conflicts", { count: sync.conflictCount })}</span>
          </button>
        )}

        {needsReauth && (
          <button
            type="button"
            className="cal-status-chip warning"
            onClick={onOpenGoogleConnect}
          >
            <AlertTriangle size={13} />
            <span>{t("Re-authenticate")}</span>
          </button>
        )}

        {hasRemote && sync.conflictCount === 0 && !needsReauth && (
          <div className="cal-sync-group">
            {sync.syncing ? (
              <span className="cal-status-chip syncing">
                <RefreshCw size={12} className="cal-spin" />
                <span>{t("Syncing…")}</span>
              </span>
            ) : sync.pendingOutboxCount > 0 ? (
              <span className="cal-status-chip pending" title={sync.lastError ?? undefined}>
                {!isOnline && <CloudOff size={12} />}
                <span>
                  {t(!isOnline ? "Offline / {count} pending" : "{count} pending", {
                    count: sync.pendingOutboxCount,
                  })}
                </span>
              </span>
            ) : sync.lastError ? (
              <span className="cal-status-chip warning" title={sync.lastError}>
                <AlertTriangle size={12} />
                <span>{sync.lastError}</span>
              </span>
            ) : null}

            <Button
              variant="ghost"
              className="cal-icon-btn"
              title={t("Sync now")}
              aria-label={t("Sync now")}
              disabled={sync.syncing}
              onClick={onSyncNow}
            >
              <RefreshCw size={14} className={sync.syncing ? "cal-spin" : undefined} />
            </Button>
          </div>
        )}

        <div className="tx-segmented cal-view-switch" role="group" aria-label={t("Calendar")}>
          <button
            type="button"
            className={view === "week" ? "active" : ""}
            aria-pressed={view === "week"}
            onClick={() => onViewChange("week")}
          >
            {t("Week")}
          </button>
          <button
            type="button"
            className={view === "day" ? "active" : ""}
            aria-pressed={view === "day"}
            onClick={() => onViewChange("day")}
          >
            {t("Day")}
          </button>
        </div>

        <Button variant="secondary" className="cal-new-btn" onClick={onNewEvent}>
          <Plus size={14} />
          <span>{t("New event")}</span>
        </Button>
      </div>
    </header>
  );
}
