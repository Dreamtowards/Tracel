import { useI18n } from "@tracel/timeline";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import { Select } from "@tracel/timeline/desktop/components/ui/Select";
import { Switch } from "@tracel/timeline/desktop/components/ui/Switch";
import { Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CalendarEvent, CalendarSource, EventDraft } from "./model";
import { parseRRule } from "./recurrence";
import {
  allDayExclusiveToInclusive,
  allDayInclusiveToExclusive,
  formatDateKey,
  getLocalTimeZone,
  getZonedParts,
  parseDateKey,
  zonedPartsToUtcMs,
} from "./time";

export type EventEditorInitial =
  | {
      mode: "create";
      calendarId: string;
      isAllDay: boolean;
      startMs: number;
      endMs: number;
      startDate: string;
      endDate: string;
    }
  | {
      mode: "edit";
      event: CalendarEvent;
      calendar: CalendarSource;
      isRecurringInstance: boolean;
      occurrenceOriginalStartMs: number | null;
      occurrenceOriginalStartDate: string | null;
      displayStartMs: number;
      displayEndMs: number;
      displayStartDate: string | null;
      displayEndDate: string | null;
    };

type RepeatPreset = "none" | "daily" | "weekly" | "weekdays" | "monthly" | "yearly" | "custom";

function detectRepeatPreset(rrule: string | null): RepeatPreset {
  if (!rrule) return "none";
  const parsed = parseRRule(rrule);
  if (!parsed) return "custom";
  if (parsed.freq === "DAILY" && parsed.interval === 1 && !parsed.byDay) return "daily";
  if (
    parsed.freq === "WEEKLY" &&
    parsed.interval === 1 &&
    parsed.byDay?.length === 5 &&
    parsed.byDay.every((d) => d.day >= 1 && d.day <= 5)
  ) {
    return "weekdays";
  }
  if (parsed.freq === "WEEKLY" && parsed.interval === 1 && (!parsed.byDay || parsed.byDay.length <= 1)) {
    return "weekly";
  }
  if (parsed.freq === "MONTHLY" && parsed.interval === 1 && !parsed.byDay && !parsed.byMonthDay) {
    return "monthly";
  }
  if (parsed.freq === "YEARLY" && parsed.interval === 1 && !parsed.byDay && !parsed.byMonthDay) {
    return "yearly";
  }
  return "custom";
}

function buildRRuleFromPreset(
  preset: RepeatPreset,
  untilDate: string,
  originalRRule: string | null,
): string | null {
  if (preset === "none") return null;
  if (preset === "custom") return originalRRule;
  const base =
    preset === "daily"
      ? "FREQ=DAILY"
      : preset === "weekly"
        ? "FREQ=WEEKLY"
        : preset === "weekdays"
          ? "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"
          : preset === "monthly"
            ? "FREQ=MONTHLY"
            : "FREQ=YEARLY";
  if (!untilDate) return base;
  return `${base};UNTIL=${untilDate.replaceAll("-", "")}T235959Z`;
}

function msToLocalInputs(ms: number, tz: string): { date: string; time: string } {
  const p = getZonedParts(ms, tz);
  return {
    date: formatDateKey(p.year, p.month, p.day),
    time: `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`,
  };
}

function localInputsToMs(dateStr: string, timeStr: string, tz: string): number {
  const { year, month, day } = parseDateKey(dateStr);
  const [hour, minute] = timeStr.split(":").map(Number);
  return zonedPartsToUtcMs(
    {
      year,
      month,
      day,
      hour: Number.isFinite(hour) ? hour : 0,
      minute: Number.isFinite(minute) ? minute : 0,
      second: 0,
    },
    tz,
  );
}

export function EventEditorDialog({
  initial,
  calendars,
  onSave,
  onDelete,
  onClose,
}: {
  initial: EventEditorInitial | null;
  calendars: readonly CalendarSource[];
  onSave: (draft: EventDraft, existing?: Extract<EventEditorInitial, { mode: "edit" }>) => void;
  onDelete: (existing: Extract<EventEditorInitial, { mode: "edit" }>) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const viewerTz = getLocalTimeZone();

  const [title, setTitle] = useState("");
  const [calendarId, setCalendarId] = useState("");
  const [isAllDay, setIsAllDay] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [endDate, setEndDate] = useState("");
  const [endTime, setEndTime] = useState("10:00");
  const [repeatPreset, setRepeatPreset] = useState<RepeatPreset>("none");
  const [untilDate, setUntilDate] = useState("");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (initial && !dialog.open) dialog.showModal();
    if (!initial && dialog.open) dialog.close();
  }, [initial]);

  useEffect(() => {
    if (!initial) return;
    if (initial.mode === "create") {
      setTitle("");
      setCalendarId(initial.calendarId);
      setIsAllDay(initial.isAllDay);
      if (initial.isAllDay) {
        setStartDate(initial.startDate);
        setEndDate(allDayExclusiveToInclusive(initial.endDate));
        setStartTime("09:00");
        setEndTime("10:00");
      } else {
        const s = msToLocalInputs(initial.startMs, viewerTz);
        const e = msToLocalInputs(initial.endMs, viewerTz);
        setStartDate(s.date);
        setStartTime(s.time);
        setEndDate(e.date);
        setEndTime(e.time);
      }
      setRepeatPreset("none");
      setUntilDate("");
      setLocation("");
      setDescription("");
    } else {
      const ev = initial.event;
      setTitle(ev.title === "(Untitled)" ? "" : ev.title);
      setCalendarId(ev.calendarId);
      setIsAllDay(ev.isAllDay);
      if (ev.isAllDay && initial.displayStartDate && initial.displayEndDate) {
        setStartDate(initial.displayStartDate);
        setEndDate(allDayExclusiveToInclusive(initial.displayEndDate));
        setStartTime("09:00");
        setEndTime("10:00");
      } else {
        const tz = ev.timezone || viewerTz;
        const s = msToLocalInputs(initial.displayStartMs, tz);
        const e = msToLocalInputs(initial.displayEndMs, tz);
        setStartDate(s.date);
        setStartTime(s.time);
        setEndDate(e.date);
        setEndTime(e.time);
      }
      setRepeatPreset(detectRepeatPreset(ev.rrule));
      const parsed = ev.rrule ? parseRRule(ev.rrule) : null;
      setUntilDate(parsed?.untilDate ?? "");
      setLocation(ev.location ?? "");
      setDescription(ev.description ?? "");
    }
  }, [initial, viewerTz]);

  if (!initial) return null;

  const isEdit = initial.mode === "edit";
  const readOnly = isEdit && initial.calendar.readOnly;
  const writableCalendars = calendars.filter((c) => !c.readOnly);
  const selectableCalendars = readOnly ? calendars : writableCalendars;
  const effectiveTz = isEdit ? initial.event.timezone || viewerTz : viewerTz;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;

    const rrule = buildRRuleFromPreset(
      repeatPreset,
      untilDate,
      isEdit ? initial.event.rrule : null,
    );

    if (isAllDay) {
      const safeEndInc = endDate < startDate ? startDate : endDate;
      const exclusiveEnd = allDayInclusiveToExclusive(safeEndInc);
      const startMs = Date.parse(`${startDate}T00:00:00Z`) - 14 * 3_600_000;
      const endMs = Date.parse(`${exclusiveEnd}T00:00:00Z`) + 14 * 3_600_000;
      onSave(
        {
          calendarId,
          title: title.trim() || "(Untitled)",
          description: description.trim() || null,
          location: location.trim() || null,
          isAllDay: true,
          startMs,
          endMs,
          startDate,
          endDate: exclusiveEnd,
          timezone: effectiveTz,
          rrule,
        },
        isEdit ? initial : undefined,
      );
      return;
    }

    const startMs = localInputsToMs(startDate, startTime, effectiveTz);
    let endMs = localInputsToMs(endDate, endTime, effectiveTz);
    if (endMs <= startMs) {
      endMs = startMs + 3_600_000;
    }
    onSave(
      {
        calendarId,
        title: title.trim() || "(Untitled)",
        description: description.trim() || null,
        location: location.trim() || null,
        isAllDay: false,
        startMs,
        endMs,
        startDate: null,
        endDate: null,
        timezone: effectiveTz,
        rrule,
      },
      isEdit ? initial : undefined,
    );
  };

  return (
    <dialog
      ref={ref}
      className="cal-dialog cal-editor-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <form onSubmit={handleSubmit}>
        <div className="cal-dialog-header">
          <h2>{t(isEdit ? "Edit event" : "New event")}</h2>
          <Button variant="ghost" className="cal-icon-btn" aria-label={t("Close")} onClick={onClose}>
            <X size={15} />
          </Button>
        </div>

        {readOnly && <p className="cal-dialog-note">{t("Read-only calendar")}</p>}

        <div className="cal-form-body">
          <input
            type="text"
            className="cal-title-input"
            autoFocus={!readOnly}
            disabled={readOnly}
            placeholder={t("Add title")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <div className="cal-form-row">
            <label htmlFor="cal-ev-source">{t("Calendar source")}</label>
            <Select
              id="cal-ev-source"
              label={t("Calendar source")}
              disabled={readOnly || selectableCalendars.length <= 1}
              value={calendarId}
              onValueChange={setCalendarId}
              options={selectableCalendars.map((c) => ({
                value: c.id,
                label: c.name,
              }))}
            />
          </div>

          <div className="cal-form-row">
            <label htmlFor="cal-ev-allday">{t("All-day")}</label>
            <Switch
              id="cal-ev-allday"
              disabled={readOnly}
              checked={isAllDay}
              onCheckedChange={(checked) => setIsAllDay(checked)}
            />
          </div>

          <div className="cal-form-row">
            <label htmlFor="cal-ev-start-date">{t(isAllDay ? "Start date" : "Start")}</label>
            <div className="cal-datetime-inputs">
              <input
                id="cal-ev-start-date"
                type="date"
                disabled={readOnly}
                value={startDate}
                onChange={(e) => {
                  const next = e.target.value;
                  setStartDate(next);
                  if (endDate < next) setEndDate(next);
                }}
              />
              {!isAllDay && (
                <input
                  type="time"
                  disabled={readOnly}
                  aria-label={t("Start")}
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                />
              )}
            </div>
          </div>

          <div className="cal-form-row">
            <label htmlFor="cal-ev-end-date">{t(isAllDay ? "End date" : "End")}</label>
            <div className="cal-datetime-inputs">
              <input
                id="cal-ev-end-date"
                type="date"
                disabled={readOnly}
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
              {!isAllDay && (
                <input
                  type="time"
                  disabled={readOnly}
                  aria-label={t("End")}
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                />
              )}
            </div>
          </div>

          <div className="cal-form-row">
            <label htmlFor="cal-ev-repeat">{t("Repeat")}</label>
            <Select
              id="cal-ev-repeat"
              label={t("Repeat")}
              disabled={readOnly || (isEdit && initial.isRecurringInstance && !initial.event.rrule)}
              value={repeatPreset}
              onValueChange={(v) => setRepeatPreset(v as RepeatPreset)}
              options={[
                { value: "none", label: t("Does not repeat") },
                { value: "daily", label: t("Daily") },
                { value: "weekly", label: t("Weekly") },
                { value: "weekdays", label: t("Every weekday (Mon–Fri)") },
                { value: "monthly", label: t("Monthly") },
                { value: "yearly", label: t("Yearly") },
                ...(repeatPreset === "custom" ? [{ value: "custom", label: t("Custom rule") }] : []),
              ]}
            />
          </div>

          {repeatPreset !== "none" && repeatPreset !== "custom" && (
            <div className="cal-form-row">
              <label htmlFor="cal-ev-until">{t("End repeat")}</label>
              <div className="cal-datetime-inputs">
                <input
                  id="cal-ev-until"
                  type="date"
                  disabled={readOnly}
                  min={startDate}
                  value={untilDate}
                  onChange={(e) => setUntilDate(e.target.value)}
                />
                {untilDate && !readOnly && (
                  <Button variant="ghost" className="cal-mini-btn" onClick={() => setUntilDate("")}>
                    {t("Never")}
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="cal-form-row">
            <label htmlFor="cal-ev-location">{t("Location")}</label>
            <input
              id="cal-ev-location"
              type="text"
              disabled={readOnly}
              placeholder={t("Add location")}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </div>

          <div className="cal-form-row cal-form-row-top">
            <label htmlFor="cal-ev-desc">{t("Description")}</label>
            <textarea
              id="cal-ev-desc"
              rows={3}
              disabled={readOnly}
              placeholder={t("Add notes")}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>

        <div className="cal-dialog-footer">
          {isEdit && !readOnly && (
            <Button
              variant="ghost"
              className="cal-danger-btn"
              onClick={() => onDelete(initial)}
            >
              <Trash2 size={14} />
              <span>{t("Delete")}</span>
            </Button>
          )}
          <div className="cal-footer-spacer" />
          <Button variant="ghost" onClick={onClose}>
            {t(readOnly ? "Close" : "Cancel")}
          </Button>
          {!readOnly && (
            <Button type="submit" variant="secondary" className="cal-primary-btn">
              {t("Save")}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}
