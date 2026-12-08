import { useI18n } from "@tracel/timeline";
import { useEffect, useState } from "react";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import { Popover, PopoverContent, PopoverTrigger } from "@tracel/timeline/desktop/components/ui/Popover";
import { Slider } from "@tracel/timeline/desktop/components/ui/Slider";
import { Switch } from "@tracel/timeline/desktop/components/ui/Switch";
import { CalendarMonthGrid } from "./CalendarMonthGrid";
import { dateKeyToLocalDate } from "./EventFields";
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Minus,
  PanelLeft,
  Plus,
  RefreshCw,
  Settings,
} from "lucide-react";
import type { CalendarAccount, EventCardStyle, SyncSummary } from "./model";
import { useCalendarPrivacy } from "./CalendarPrivacy";
import type { PrivacyPreferences } from "./privacy";
import {
  DEFAULT_EVENT_LIGHTNESS,
  DEFAULT_EVENT_SATURATION,
  DEFAULT_HOUR_HEIGHT,
  MAX_HOUR_HEIGHT,
  MAX_VISIBLE_DAYS,
  MIN_HOUR_HEIGHT,
  MIN_VISIBLE_DAYS,
  getIsoWeekNumber,
  formatDateKey,
  parseDateKey,
} from "./time";

function formatPeriodTitle(
  visibleDays: number,
  visibleDateKeys: readonly string[],
  anchorDateKey: string,
  locale: string,
): string {
  if (visibleDays === 1) {
    const p = parseDateKey(anchorDateKey);
    const dt = new Date(Date.UTC(p.year, p.month - 1, p.day, 12));
    const intlLocale = locale.startsWith("zh") ? "zh-CN" : "en-US";
    const weekday = new Intl.DateTimeFormat(intlLocale, {
      timeZone: "UTC",
      weekday: "short",
    }).format(dt);
    return `${p.year}.${String(p.month).padStart(2, "0")}.${String(p.day).padStart(2, "0")} ${weekday}`;
  }

  const first = parseDateKey(visibleDateKeys[0] ?? anchorDateKey);
  const last = parseDateKey(visibleDateKeys[visibleDateKeys.length - 1] ?? anchorDateKey);
  const startYm = `${first.year}.${String(first.month).padStart(2, "0")}`;
  if (first.year === last.year && first.month === last.month) {
    return startYm;
  }
  if (first.year === last.year) {
    return `${startYm}–${String(last.month).padStart(2, "0")}`;
  }
  return `${startYm}–${last.year}.${String(last.month).padStart(2, "0")}`;
}

export function CalendarToolbar({
  visibleDays,
  onVisibleDaysChange,
  showWeekNumber,
  onShowWeekNumberChange,
  hourHeight,
  onHourHeightChange,
  use24Hour,
  onUse24HourChange,
  eventStyle,
  onEventStyleChange,
  eventSaturation,
  onEventSaturationChange,
  eventLightness,
  onEventLightnessChange,
  privacy,
  onPrivacyChange,
  anchorDateKey,
  todayKey,
  visibleDateKeys,
  sidebarOpen,
  onToggleSidebar,
  onPrev,
  onNext,
  onToday,
  onSelectDateKey,
  onSyncNow,
  syncUploadDelaySeconds,
  savingSyncUploadDelay,
  onSyncUploadDelayChange,
  onOpenConflicts,
  onOpenGoogleConnect,
  accounts,
  sync,
  isOnline,
}: {
  visibleDays: number;
  onVisibleDaysChange: (days: number) => void;
  showWeekNumber: boolean;
  onShowWeekNumberChange: (show: boolean) => void;
  hourHeight: number;
  onHourHeightChange: (height: number) => void;
  use24Hour: boolean;
  onUse24HourChange: (use24Hour: boolean) => void;
  eventStyle: EventCardStyle;
  onEventStyleChange: (style: EventCardStyle) => void;
  eventSaturation: number;
  onEventSaturationChange: (val: number) => void;
  eventLightness: number;
  onEventLightnessChange: (val: number) => void;
  privacy: PrivacyPreferences;
  onPrivacyChange: (next: PrivacyPreferences) => void;
  anchorDateKey: string;
  todayKey: string;
  visibleDateKeys: readonly string[];
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  onSelectDateKey: (dateKey: string) => void;
  onSyncNow: () => void;
  syncUploadDelaySeconds: number;
  savingSyncUploadDelay: boolean;
  onSyncUploadDelayChange?: (seconds: number) => void;
  onOpenConflicts: () => void;
  onOpenGoogleConnect: () => void;
  accounts: readonly CalendarAccount[];
  sync: SyncSummary;
  isOnline: boolean;
}) {
  const { t, locale } = useI18n();
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const { text } = useCalendarPrivacy();
  const remoteAccounts = accounts.filter((a) => a.provider !== "local");
  const hasRemote = remoteAccounts.length > 0;
  const needsReauth = remoteAccounts.some((a) => a.status === "reauth_required");
  const title = formatPeriodTitle(visibleDays, visibleDateKeys, anchorDateKey, locale);
  const weekNum = getIsoWeekNumber(visibleDateKeys[0] ?? anchorDateKey);
  const isCustomDays = visibleDays !== 1 && visibleDays !== 7;
  const { year, month, day } = parseDateKey(anchorDateKey);
  const selectedDate = new Date(year, month - 1, day);
  const [pickerMonth, setPickerMonth] = useState<Date>(selectedDate);

  useEffect(() => {
    if (datePickerOpen) {
      setPickerMonth(new Date(year, month - 1, day));
    }
  }, [datePickerOpen, year, month, day]);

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
          <Button
            variant="ghost"
            className="cal-icon-btn"
            title={t("Next period")}
            aria-label={t("Next period")}
            onClick={onNext}
          >
            <ChevronRight size={15} />
          </Button>
          <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="cal-period-trigger"
                aria-label={t("Select date")}
                title={t("Select date")}
              >
                <span className="cal-period-heading">
                  <span className="cal-period-label">{title}</span>
                  {showWeekNumber && (
                    <span className="cal-week-label" title={t("Week {count}", { count: weekNum })}>
                      {`· ${weekNum}`}
                    </span>
                  )}
                </span>
                <ChevronDown size={12} className="cal-period-caret" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="cal-date-popover" align="start" aria-label={t("Select date")}>
              <CalendarMonthGrid
                today={dateKeyToLocalDate(todayKey)}
                showWeekNumber={showWeekNumber}
                selected={selectedDate}
                month={pickerMonth}
                onMonthChange={setPickerMonth}
                onSelectDate={(date) => {
                  onSelectDateKey(formatDateKey(date.getFullYear(), date.getMonth() + 1, date.getDate()));
                  setDatePickerOpen(false);
                }}
              />
            </PopoverContent>
          </Popover>
        </div>

        <Button variant="secondary" className="cal-today-btn" onClick={onToday}>
          {t("Today")}
        </Button>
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
              <span className="cal-status-chip pending" title={sync.lastError ? text(sync.lastError) : undefined}>
                {!isOnline && <CloudOff size={12} />}
                <span>
                  {t(!isOnline ? "Offline / {count} pending" : "{count} pending", {
                    count: sync.pendingOutboxCount,
                  })}
                </span>
              </span>
            ) : sync.lastError ? (
              <span className="cal-status-chip warning" title={text(sync.lastError)}>
                <AlertTriangle size={12} />
                <span>{text(sync.lastError)}</span>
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
            className={visibleDays === 7 ? "active" : ""}
            aria-pressed={visibleDays === 7}
            onClick={() => onVisibleDaysChange(7)}
          >
            {t("Week")}
          </button>
          {isCustomDays && (
            <button
              type="button"
              className="active"
              aria-pressed="true"
              onClick={() => onVisibleDaysChange(visibleDays)}
            >
              {t("{count}d", { count: visibleDays })}
            </button>
          )}
          <button
            type="button"
            className={visibleDays === 1 ? "active" : ""}
            aria-pressed={visibleDays === 1}
            onClick={() => onVisibleDaysChange(1)}
          >
            {t("Day")}
          </button>
        </div>

        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              className="cal-icon-btn"
              title={t("Calendar settings")}
              aria-label={t("Calendar settings")}
            >
              <Settings size={14} />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="cal-settings-popover" align="end">
            <div className="cal-settings-row">
              <div>
                <label htmlFor="cal-setting-weeknum">{t("Show week numbers")}</label>
              </div>
              <Switch
                id="cal-setting-weeknum"
                checked={showWeekNumber}
                onCheckedChange={onShowWeekNumberChange}
              />
            </div>

            <div className="cal-settings-row">
              <span>{t("Time format")}</span>
              <div className="cal-settings-segmented" role="group" aria-label={t("Time format")}>
                <button
                  type="button"
                  className={use24Hour ? "active" : ""}
                  aria-pressed={use24Hour}
                  onClick={() => onUse24HourChange(true)}
                >
                  {t("24-hour")}
                </button>
                <button
                  type="button"
                  className={!use24Hour ? "active" : ""}
                  aria-pressed={!use24Hour}
                  onClick={() => onUse24HourChange(false)}
                >
                  AM/PM
                </button>
              </div>
            </div>

            <div className="cal-settings-row">
              <span>{t("Event style")}</span>
              <div className="cal-settings-segmented" role="group" aria-label={t("Event style")}>
                <button
                  type="button"
                  className={eventStyle === "solid" ? "active" : ""}
                  aria-pressed={eventStyle === "solid"}
                  onClick={() => onEventStyleChange("solid")}
                >
                  Google
                </button>
                <button
                  type="button"
                  className={eventStyle === "tinted" ? "active" : ""}
                  aria-pressed={eventStyle === "tinted"}
                  onClick={() => onEventStyleChange("tinted")}
                >
                  {t("Classic")}
                </button>
              </div>
            </div>

            <div className="cal-settings-block">
              <div className="cal-settings-head"><span>{t("Recording privacy")}</span></div>
              <div className="cal-settings-segmented cal-privacy-modes" role="group" aria-label={t("Recording privacy")}>
                {([
                  ["off", "Off"], ["shuffle", "Shuffle characters"],
                  ["random", "Similar characters"], ["mask", "Asterisk masking"],
                ] as const).map(([mode, label]) => (
                  <button key={mode} type="button" className={privacy.mode === mode ? "active" : ""}
                    aria-pressed={privacy.mode === mode} onClick={() => onPrivacyChange({ ...privacy, mode })}>
                    {t(label)}
                  </button>
                ))}
              </div>
              {(privacy.mode === "mask" || privacy.mode === "random") && (
                <div className="cal-settings-row cal-privacy-prefix">
                  <span>{t("Keep beginning")}</span>
                  <div className="cal-settings-segmented" role="group" aria-label={t("Keep beginning")}>
                    {([0, 1, 2] as const).map((preserveLeading) => (
                      <button key={preserveLeading} type="button"
                        className={privacy.preserveLeading === preserveLeading ? "active" : ""}
                        aria-pressed={privacy.preserveLeading === preserveLeading}
                        onClick={() => onPrivacyChange({ ...privacy, preserveLeading })}>
                        {t(preserveLeading === 0 ? "Keep none" : preserveLeading === 1 ? "1 character" : "2 characters")}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <p className="cal-settings-help">{t("Conceals read-only text. Editable fields show original content.")}</p>
            </div>

            {eventStyle === "solid" && (
              <div className="cal-settings-block">
                <div className="cal-settings-head">
                  <span>{t("Saturation")}</span>
                  {(eventSaturation !== DEFAULT_EVENT_SATURATION ||
                    eventLightness !== DEFAULT_EVENT_LIGHTNESS) && (
                    <Button
                      variant="ghost"
                      className="cal-mini-btn"
                      onClick={() => {
                        onEventSaturationChange(DEFAULT_EVENT_SATURATION);
                        onEventLightnessChange(DEFAULT_EVENT_LIGHTNESS);
                      }}
                    >
                      {t("Reset")}
                    </Button>
                  )}
                </div>
                <div className="cal-zoom-control">
                  <Slider
                    aria-label={t("Saturation")}
                    min={0}
                    max={150}
                    step={5}
                    value={[eventSaturation]}
                    onValueChange={([next]) => {
                      if (typeof next === "number") onEventSaturationChange(next);
                    }}
                  />
                  <span className="cal-zoom-value">{`${eventSaturation}%`}</span>
                </div>

                <div className="cal-settings-head">
                  <span>{t("Lightness")}</span>
                </div>
                <div className="cal-zoom-control">
                  <Slider
                    aria-label={t("Lightness")}
                    min={30}
                    max={130}
                    step={5}
                    value={[eventLightness]}
                    onValueChange={([next]) => {
                      if (typeof next === "number") onEventLightnessChange(next);
                    }}
                  />
                  <span className="cal-zoom-value">{`${eventLightness}%`}</span>
                </div>
              </div>
            )}

            <div className="cal-settings-block">
              <div className="cal-settings-head">
                <span>{t("Visible days")}</span>
                <small>{t("{min}–{max} · Ctrl+Shift+Scroll", { min: MIN_VISIBLE_DAYS, max: MAX_VISIBLE_DAYS })}</small>
              </div>
              <div className="cal-days-control">
                <Button
                  variant="secondary"
                  className="cal-step-btn"
                  disabled={visibleDays <= MIN_VISIBLE_DAYS}
                  aria-label={t("Previous period")}
                  onClick={() => onVisibleDaysChange(visibleDays - 1)}
                >
                  <Minus size={12} />
                </Button>
                <span className="cal-days-value">{t("{count} days", { count: visibleDays })}</span>
                <Button
                  variant="secondary"
                  className="cal-step-btn"
                  disabled={visibleDays >= MAX_VISIBLE_DAYS}
                  aria-label={t("Next period")}
                  onClick={() => onVisibleDaysChange(visibleDays + 1)}
                >
                  <Plus size={12} />
                </Button>
              </div>
              <div className="cal-days-presets">
                {[1, 3, 4, 5, 7].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={visibleDays === n ? "active" : ""}
                    aria-pressed={visibleDays === n}
                    onClick={() => onVisibleDaysChange(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="cal-settings-block">
              <div className="cal-settings-head">
                <span>{t("Hour height")}</span>
                <small>{t("Ctrl+Scroll")}</small>
              </div>
              <div className="cal-zoom-control">
                <Slider
                  aria-label={t("Hour height")}
                  min={MIN_HOUR_HEIGHT}
                  max={MAX_HOUR_HEIGHT}
                  step={4}
                  value={[hourHeight]}
                  onValueChange={([next]) => {
                    if (typeof next === "number") onHourHeightChange(next);
                  }}
                />
                <span className="cal-zoom-value">{`${hourHeight}px`}</span>
                {hourHeight !== DEFAULT_HOUR_HEIGHT && (
                  <Button
                    variant="ghost"
                    className="cal-mini-btn"
                    onClick={() => onHourHeightChange(DEFAULT_HOUR_HEIGHT)}
                  >
                    {t("Reset")}
                  </Button>
                )}
              </div>
            </div>
            {onSyncUploadDelayChange && (
              <div className="cal-settings-block">
                <div className="cal-settings-head">
                  <span>{t("Google Calendar sync delay")}</span>
                </div>
                <div className="cal-settings-segmented" role="group" aria-label={t("Google Calendar sync delay")}>
                  {[0, 10, 30, 60].map((seconds) => (
                    <button
                      key={seconds}
                      type="button"
                      className={syncUploadDelaySeconds === seconds ? "active" : ""}
                      aria-pressed={syncUploadDelaySeconds === seconds}
                      disabled={savingSyncUploadDelay}
                      onClick={() => onSyncUploadDelayChange(seconds)}
                    >
                      {seconds === 0 ? t("Immediately") : t("{count} sec", { count: seconds })}
                    </button>
                  ))}
                </div>
                <p className="cal-settings-help">{t("Wait after the last edit before uploading changes.")}</p>
              </div>
            )}
          </PopoverContent>
        </Popover>
      </div>
    </header>
  );
}
