import { useI18n } from "@tracel/timeline";
import type { TagStat } from "./eventAnnotations";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import { Popover, PopoverContent, PopoverTrigger } from "@tracel/timeline/desktop/components/ui/Popover";
import {
  Check,
  Cloud,
  Lock,
  MoreHorizontal,
  Pin,
  Plus,
  Trash2,
  Unplug,
} from "lucide-react";
import { useEffect, useState } from "react";
import { CalendarMonthGrid } from "./CalendarMonthGrid";
import {
  CALENDAR_COLORS,
  type CalendarAccount,
  type CalendarDraft,
  type CalendarPatch,
  type CalendarSource,
} from "./model";
import { formatDateKey, parseDateKey } from "./time";
import { useCalendarPrivacy } from "./CalendarPrivacy";

function dateKeyToLocalDate(key: string): Date {
  const { year, month, day } = parseDateKey(key);
  return new Date(year, month - 1, day);
}

function CalendarSourceRow({
  calendar,
  canDelete,
  isDefault = false,
  onSetDefault,
  onUpdate,
  onDelete,
}: {
  calendar: CalendarSource;
  canDelete: boolean;
  isDefault?: boolean;
  onSetDefault?: (calendarId: string | null) => void;
  onUpdate: (id: string, patch: CalendarPatch) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const { text } = useCalendarPrivacy();
  const [menuOpen, setMenuOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState(calendar.name);
  const isLocal = calendar.provider === "local";

  useEffect(() => {
    setNameDraft(calendar.name);
  }, [calendar.name]);

  return (
    <div className="cal-source-row">
      <label className="cal-source-toggle">
        <input
          type="checkbox"
          checked={calendar.visible}
          onChange={(e) => void onUpdate(calendar.id, { visible: e.target.checked })}
        />
        <span
          className="cal-source-box"
          style={{
            borderColor: calendar.color,
            backgroundColor: calendar.visible ? calendar.color : "transparent",
          }}
        >
          {calendar.visible && <Check size={10} strokeWidth={3} />}
        </span>
        <span className="cal-source-name" title={text(calendar.name)}>
          {text(calendar.name)}
        </span>
      </label>

      {isDefault && (
        <span className="cal-source-default-icon" title={t("Default calendar")}>
          <Pin size={10} fill="currentColor" />
        </span>
      )}

      {calendar.readOnly && (
        <span className="cal-source-lock" title={t("Read-only calendar")}>
          <Lock size={11} />
        </span>
      )}

      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="cal-source-more"
            aria-label={text(calendar.name)}
          >
            <MoreHorizontal size={13} />
          </button>
        </PopoverTrigger>
        <PopoverContent className="cal-source-popover" align="start">
          {isLocal && (
            <form
              className="cal-inline-rename"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = nameDraft.trim();
                if (trimmed && trimmed !== calendar.name) {
                  void onUpdate(calendar.id, { name: trimmed });
                }
                setMenuOpen(false);
              }}
            >
              <input
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                aria-label={t("Calendar name")}
              />
              <Button type="submit" variant="secondary" className="cal-mini-btn">
                {t("Save")}
              </Button>
            </form>
          )}
          <div className="cal-color-grid" role="group" aria-label={t("Color")}>
            {CALENDAR_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={`cal-color-dot${calendar.color.toLowerCase() === color.toLowerCase() ? " active" : ""}`}
                style={{ backgroundColor: color }}
                aria-label={color}
                onClick={() => {
                  void onUpdate(calendar.id, { color });
                  if (!isLocal) setMenuOpen(false);
                }}
              />
            ))}
          </div>
          {!calendar.readOnly && onSetDefault && (
            <button
              type="button"
              className={`cal-popover-action${isDefault ? " is-active" : ""}`}
              onClick={() => {
                onSetDefault(isDefault ? null : calendar.id);
                setMenuOpen(false);
              }}
            >
              <Pin size={13} fill={isDefault ? "currentColor" : "none"} />
              <span>{t(isDefault ? "Default calendar" : "Set as default")}</span>
            </button>
          )}
          {isLocal && canDelete && (
            <button
              type="button"
              className="cal-popover-danger"
              onClick={() => {
                setMenuOpen(false);
                void onDelete(calendar.id);
              }}
            >
              <Trash2 size={13} />
              <span>{t("Delete calendar")}</span>
            </button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function CalendarSidebar({
  anchorDateKey,
  todayKey,
  showWeekNumber,
  onSelectDateKey,
  accounts,
  calendars,
  onCreateCalendar,
  onUpdateCalendar,
  onDeleteCalendar,
  defaultCalendarId = null,
  onSetDefaultCalendar,
  hasTasks = false,
  showTasks = true,
  onToggleShowTasks,
  tagStats = [],
  selectedTag = null,
  onSelectTag,
  onOpenGoogleConnect,
  onDisconnectGoogle,
}: {
  anchorDateKey: string;
  todayKey: string;
  showWeekNumber: boolean;
  onSelectDateKey: (dateKey: string) => void;
  accounts: readonly CalendarAccount[];
  calendars: readonly CalendarSource[];
  onCreateCalendar: (draft: CalendarDraft) => Promise<void>;
  onUpdateCalendar: (id: string, patch: CalendarPatch) => Promise<void>;
  onDeleteCalendar: (id: string) => Promise<void>;
  defaultCalendarId?: string | null;
  onSetDefaultCalendar?: (calendarId: string | null) => void;
  hasTasks?: boolean;
  showTasks?: boolean;
  onToggleShowTasks?: (next: boolean) => void;
  tagStats?: readonly TagStat[];
  selectedTag?: string | null;
  onSelectTag?: (tag: string | null) => void;
  onOpenGoogleConnect: () => void;
  onDisconnectGoogle: (accountId: string) => Promise<void>;
}) {
  const { t, locale } = useI18n();
  const { text } = useCalendarPrivacy();
  const selectedDate = dateKeyToLocalDate(anchorDateKey);
  const [month, setMonth] = useState<Date>(selectedDate);
  const [creatingLocal, setCreatingLocal] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<string>(CALENDAR_COLORS[1]);

  useEffect(() => {
    const next = dateKeyToLocalDate(anchorDateKey);
    setMonth((prev) =>
      prev.getFullYear() === next.getFullYear() && prev.getMonth() === next.getMonth()
        ? prev
        : next,
    );
  }, [anchorDateKey]);

  const localCalendars = calendars.filter((c) => c.provider === "local");
  const remoteAccounts = accounts.filter((a) => a.provider !== "local");

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    await onCreateCalendar({ name: trimmed, color: newColor });
    setNewName("");
    setCreatingLocal(false);
  };

  return (
    <aside className="cal-sidebar" aria-label={t("Calendar")}>
      <div className="cal-mini-wrap">
        <CalendarMonthGrid
          today={dateKeyToLocalDate(todayKey)}
          showWeekNumber={showWeekNumber}
          selected={selectedDate}
          month={month}
          onMonthChange={setMonth}
          onSelectDate={(day) =>
            onSelectDateKey(
              formatDateKey(day.getFullYear(), day.getMonth() + 1, day.getDate()),
            )
          }
        />
      </div>

      <div className="cal-sidebar-scroll">
        <section className="cal-sidebar-section">
          <div className="cal-section-header">
            <h2>{t("Local calendars")}</h2>
            <button
              type="button"
              className="cal-section-action"
              title={t("New calendar")}
              aria-label={t("New calendar")}
              onClick={() => setCreatingLocal((v) => !v)}
            >
              <Plus size={13} />
            </button>
          </div>

          {creatingLocal && (
            <form className="cal-new-cal-form" onSubmit={(e) => void handleCreate(e)}>
              <input
                type="text"
                autoFocus
                placeholder={t("Calendar name")}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <div className="cal-color-grid">
                {CALENDAR_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`cal-color-dot${newColor === c ? " active" : ""}`}
                    style={{ backgroundColor: c }}
                    aria-label={c}
                    onClick={() => setNewColor(c)}
                  />
                ))}
              </div>
              <div className="cal-new-cal-actions">
                <Button
                  variant="ghost"
                  className="cal-mini-btn"
                  onClick={() => setCreatingLocal(false)}
                >
                  {t("Cancel")}
                </Button>
                <Button
                  type="submit"
                  variant="secondary"
                  className="cal-mini-btn"
                  disabled={!newName.trim()}
                >
                  {t("Create")}
                </Button>
              </div>
            </form>
          )}

          <div className="cal-source-list">
            {localCalendars.map((cal) => (
              <CalendarSourceRow
                key={cal.id}
                calendar={cal}
                canDelete={localCalendars.length > 1}
                isDefault={defaultCalendarId === cal.id}
                onSetDefault={onSetDefaultCalendar}
                onUpdate={onUpdateCalendar}
                onDelete={onDeleteCalendar}
              />
            ))}
            {hasTasks && onToggleShowTasks && (
              <div className="cal-source-row">
                <label className="cal-source-toggle">
                  <input
                    type="checkbox"
                    checked={showTasks}
                    onChange={(e) => onToggleShowTasks(e.target.checked)}
                  />
                  <span
                    className="cal-source-box"
                    style={{
                      borderColor: "#668be1",
                      backgroundColor: showTasks ? "#668be1" : "transparent",
                    }}
                  >
                    {showTasks && <Check size={10} strokeWidth={3} />}
                  </span>
                  <span className="cal-source-name" title={t("Tasks")}>
                    {t("Tasks")}
                  </span>
                </label>
              </div>
            )}
          </div>
        </section>

        {remoteAccounts.map((acc) => {
          const accCalendars = calendars.filter((c) => c.accountId === acc.id);
          return (
            <section key={acc.id} className="cal-sidebar-section">
              <div className="cal-section-header">
                <h2 title={text(acc.email ?? acc.displayName)}>
                  {text(acc.email ?? acc.displayName)}
                </h2>
                <button
                  type="button"
                  className="cal-section-action"
                  title={t("Disconnect")}
                  aria-label={t("Disconnect")}
                  onClick={() => void onDisconnectGoogle(acc.id)}
                >
                  <Unplug size={12} />
                </button>
              </div>
              {acc.status === "reauth_required" && (
                <button
                  type="button"
                  className="cal-reauth-banner"
                  onClick={onOpenGoogleConnect}
                >
                  {t("Re-authenticate")}
                </button>
              )}
              <div className="cal-source-list">
                {accCalendars.map((cal) => (
                  <CalendarSourceRow
                    key={cal.id}
                    calendar={cal}
                    canDelete={false}
                    isDefault={defaultCalendarId === cal.id}
                    onSetDefault={onSetDefaultCalendar}
                    onUpdate={onUpdateCalendar}
                    onDelete={onDeleteCalendar}
                  />
                ))}
              </div>
            </section>
          );
        })}

        {tagStats.length > 0 && onSelectTag && (
          <section className="cal-sidebar-section">
            <div className="cal-section-header">
              <h2>{t("Tags")}</h2>
              {selectedTag && (
                <button
                  type="button"
                  className="cal-section-action cal-tag-clear-btn"
                  onClick={() => onSelectTag(null)}
                >
                  {t("Clear filter")}
                </button>
              )}
            </div>
            <div className="cal-sidebar-tags">
              {tagStats.map((item) => {
                const isActive =
                  selectedTag !== null &&
                  selectedTag.toLocaleLowerCase() === item.tag.toLocaleLowerCase();
                return (
                  <button
                    key={item.tag}
                    type="button"
                    className={`cal-sidebar-tag${isActive ? " active" : ""}`}
                    aria-pressed={isActive}
                    onClick={() => onSelectTag(isActive ? null : item.tag)}
                  >
                    <span className="cal-sidebar-tag-name">{text(item.tag)}</span>
                    <span className="cal-sidebar-tag-count">{item.count}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      <div className="cal-sidebar-footer">
        <Button
          variant="secondary"
          className="cal-connect-btn"
          onClick={onOpenGoogleConnect}
        >
          <Cloud size={14} />
          <span>{t("Connect Google Calendar")}</span>
        </Button>
      </div>
    </aside>
  );
}
