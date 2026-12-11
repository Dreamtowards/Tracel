import { useI18n } from "@tracel/timeline";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import { Select } from "@tracel/timeline/desktop/components/ui/Select";
import { Switch } from "@tracel/timeline/desktop/components/ui/Switch";
import { Strikethrough, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  EditorCalendarPicker,
  EditorColorPicker,
  EditorDatePicker,
  EditorTimePicker,
  localInputsToMs,
  msToLocalInputs,
  timeStrToMinutes,
} from "./EventFields";
import type { QuickDraftOverride } from "./EventQuickPopover";
import {
  formatEventDescription,
  parseEventDescription,
  parseEventTitle,
  toggleEventTitleStrike,
  type EventPropEntry,
} from "./eventAnnotations";
import { EventTagsField } from "./EventTagsField";
import { selectableEventCalendars } from "./editorCalendars";
import { timeZoneLabel } from "./timeZoneCatalog";
import { useCalendarPrivacy } from "./CalendarPrivacy";
import type {
  CalendarEvent,
  CalendarSource,
  EventCardStyle,
  EventDraft,
} from "./model";
import {
  buildRRuleFromPreset,
  detectRepeatPreset,
  repeatUntilDate,
  type RepeatPreset,
} from "./editorRecurrence";
import {
  DEFAULT_EVENT_LIGHTNESS,
  DEFAULT_EVENT_SATURATION,
  allDayExclusiveToInclusive,
  allDayInclusiveToExclusive,
} from "./time";

export type EventEditorInitial =
  | {
      mode: "create";
      calendarId: string;
      timezone: string;
      isAllDay: boolean;
      startMs: number;
      endMs: number;
      startDate: string;
      endDate: string;
      draftOverride?: QuickDraftOverride;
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
      draftOverride?: QuickDraftOverride;
    };

export function EventEditorDialog({
  initial,
  calendars,
  availableTags = [],
  defaultCalendarId = null,
  onSetDefaultCalendar,
  use24Hour = true,
  eventStyle = "solid",
  eventSaturation = DEFAULT_EVENT_SATURATION,
  eventLightness = DEFAULT_EVENT_LIGHTNESS,
  onSave,
  onDelete,
  onClose,
  saving = false,
}: {
  initial: EventEditorInitial | null;
  calendars: readonly CalendarSource[];
  availableTags?: readonly string[];
  defaultCalendarId?: string | null;
  onSetDefaultCalendar?: (calendarId: string | null) => void;
  use24Hour?: boolean;
  eventStyle?: EventCardStyle;
  eventSaturation?: number;
  eventLightness?: number;
  onSave: (draft: EventDraft, existing?: Extract<EventEditorInitial, { mode: "edit" }>) => void;
  onDelete: (existing: Extract<EventEditorInitial, { mode: "edit" }>) => void;
  onClose: () => void;
  saving?: boolean;
}) {
  const { t, locale } = useI18n();
  const { text } = useCalendarPrivacy();

  const [title, setTitle] = useState("");
  const [calendarId, setCalendarId] = useState("");
  const [colorOverride, setColorOverride] = useState<string | null>(null);
  const [isAllDay, setIsAllDay] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [endDate, setEndDate] = useState("");
  const [endTime, setEndTime] = useState("10:00");
  const [repeatPreset, setRepeatPreset] = useState<RepeatPreset>("none");
  const [untilDate, setUntilDate] = useState("");
  const [location, setLocation] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [eventProps, setEventProps] = useState<EventPropEntry[]>([]);

  useEffect(() => {
    if (!initial) return;
    const timezone = initial.mode === "create" ? initial.timezone : initial.event.timezone || initial.calendar.timezone;
    if (initial.mode === "create") {
      const ov = initial.draftOverride;
      setTitle(ov?.title ?? "");
      setCalendarId(ov?.calendarId ?? initial.calendarId);
      setColorOverride(ov?.colorOverride ?? null);
      setIsAllDay(initial.isAllDay);
      if (ov) {
        setStartDate(ov.startDate);
        setStartTime(ov.startTime);
        setEndDate(ov.endDate);
        setEndTime(ov.endTime);
      } else if (initial.isAllDay) {
        setStartDate(initial.startDate);
        setEndDate(allDayExclusiveToInclusive(initial.endDate));
        setStartTime("09:00");
        setEndTime("10:00");
      } else {
        const s = msToLocalInputs(initial.startMs, timezone);
        const e = msToLocalInputs(initial.endMs, timezone);
        setStartDate(s.date);
        setStartTime(s.time);
        setEndDate(e.date);
        setEndTime(e.time);
      }
      setRepeatPreset("none");
      setUntilDate("");
      setLocation(ov?.location ?? "");
      const parsedDesc = parseEventDescription(ov?.description ?? "");
      setNoteBody(parsedDesc.body);
      setTags(parsedDesc.tags);
      setEventProps(parsedDesc.props);
    } else {
      const ev = initial.event;
      const ov = initial.draftOverride;
      setTitle(ov ? ov.title : ev.title === "(Untitled)" ? "" : ev.title);
      setCalendarId(ov?.calendarId ?? ev.calendarId);
      setColorOverride(ov ? ov.colorOverride : (ev.colorOverride ?? null));
      setIsAllDay(ev.isAllDay);
      if (ov) {
        setStartDate(ov.startDate);
        setStartTime(ov.startTime);
        setEndDate(ov.endDate);
        setEndTime(ov.endTime);
      } else if (ev.isAllDay && initial.displayStartDate && initial.displayEndDate) {
        setStartDate(initial.displayStartDate);
        setEndDate(allDayExclusiveToInclusive(initial.displayEndDate));
        setStartTime("09:00");
        setEndTime("10:00");
      } else {
        const s = msToLocalInputs(initial.displayStartMs, timezone);
        const e = msToLocalInputs(initial.displayEndMs, timezone);
        setStartDate(s.date);
        setStartTime(s.time);
        setEndDate(e.date);
        setEndTime(e.time);
      }
      setRepeatPreset(detectRepeatPreset(ev.rrule));
      setUntilDate(repeatUntilDate(ev.rrule, timezone));
      setLocation(ov ? ov.location : (ev.location ?? ""));
      const parsedDesc = parseEventDescription(ov ? ov.description : (ev.description ?? ""));
      setNoteBody(parsedDesc.body);
      setTags(parsedDesc.tags);
      setEventProps(parsedDesc.props);
    }
  }, [initial]);

  useEffect(() => {
    if (!initial) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [initial, onClose]);

  const selectedCalendar = useMemo(
    () =>
      calendars.find((c) => c.id === calendarId) ??
      (initial?.mode === "edit" ? initial.calendar : undefined),
    [calendars, calendarId, initial],
  );

  if (!initial) return null;

  const isEdit = initial.mode === "edit";
  const readOnly = isEdit && initial.calendar.readOnly;
  const canMoveCalendar =
    !isEdit || (!initial.event.rrule && !initial.isRecurringInstance);
  const selectableCalendars = selectableEventCalendars(calendars, isEdit
    ? { calendar: initial.calendar, isRecurring: !canMoveCalendar }
    : undefined);
  const effectiveTz = isEdit ? initial.event.timezone || initial.calendar.timezone : initial.timezone;
  const calendarBaseColor = selectedCalendar?.color ?? "#5b9bd5";

  const shiftEndByDuration = (nextStartDate: string, nextStartTime: string) => {
    if (isAllDay || !startDate || !endDate) {
      if (endDate < nextStartDate) setEndDate(nextStartDate);
      return;
    }
    const prevStartMs = localInputsToMs(startDate, startTime, effectiveTz);
    const prevEndMs = localInputsToMs(endDate, endTime, effectiveTz);
    const durationMs = prevEndMs > prevStartMs ? prevEndMs - prevStartMs : 3_600_000;
    const nextStartMs = localInputsToMs(nextStartDate, nextStartTime, effectiveTz);
    const nextEnd = msToLocalInputs(nextStartMs + durationMs, effectiveTz);
    setEndDate(nextEnd.date);
    setEndTime(nextEnd.time);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || saving) return;

    const rrule = buildRRuleFromPreset(
      repeatPreset,
      untilDate,
      isEdit ? initial.event.rrule : null,
      effectiveTz,
      isAllDay,
    );

    const normalizedColorOverride =
      colorOverride && colorOverride.toLowerCase() !== calendarBaseColor.toLowerCase()
        ? colorOverride
        : null;

    if (isAllDay) {
      const safeEndInc = endDate < startDate ? startDate : endDate;
      const exclusiveEnd = allDayInclusiveToExclusive(safeEndInc);
      const startMs = Date.parse(`${startDate}T00:00:00Z`) - 14 * 3_600_000;
      const endMs = Date.parse(`${exclusiveEnd}T00:00:00Z`) + 14 * 3_600_000;
      onSave(
        {
          calendarId,
          title: title.trim() || "(Untitled)",
          description: formatEventDescription(noteBody, tags, eventProps),
          location: location.trim() || null,
          isAllDay: true,
          startMs,
          endMs,
          startDate,
          endDate: exclusiveEnd,
          timezone: effectiveTz,
          rrule,
          colorOverride: normalizedColorOverride,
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
        description: formatEventDescription(noteBody, tags, eventProps),
        location: location.trim() || null,
        isAllDay: false,
        startMs,
        endMs,
        startDate: null,
        endDate: null,
        timezone: effectiveTz,
        rrule,
        colorOverride: normalizedColorOverride,
      },
      isEdit ? initial : undefined,
    );
  };

  const modalNode = (
    <div
      className="cal-modal-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cal-dialog cal-editor-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cal-editor-title"
      >
        <form onSubmit={handleSubmit}>
          <fieldset className="cal-event-fieldset" disabled={saving}>
          <div className="cal-dialog-header">
            <h2 id="cal-editor-title">{t(isEdit ? "Edit event" : "New event")}</h2>
            <Button variant="ghost" className="cal-icon-btn" aria-label={t("Close")} onClick={onClose}>
              <X size={15} />
            </Button>
          </div>

          {readOnly && <p className="cal-dialog-note">{t("Read-only calendar")}</p>}

          <div className="cal-form-body">
            <div className="cal-editor-title-row">
              <input
                type="text"
                className={`cal-title-input${parseEventTitle(title).struck ? " is-struck" : ""}`}
                autoFocus={!readOnly}
                disabled={readOnly}
                placeholder={t("Add title")}
                value={readOnly ? text(title) : title}
                onChange={(e) => setTitle(e.target.value)}
              />
              {!readOnly && (
                <Button
                  variant="ghost"
                  className={`cal-icon-btn cal-strike-btn${parseEventTitle(title).struck ? " active" : ""}`}
                  title={t(parseEventTitle(title).struck ? "Remove strikethrough" : "Strike through")}
                  aria-label={t(parseEventTitle(title).struck ? "Remove strikethrough" : "Strike through")}
                  aria-pressed={parseEventTitle(title).struck}
                  onClick={() => setTitle((prev) => toggleEventTitleStrike(prev))}
                >
                  <Strikethrough size={14} />
                </Button>
              )}
            </div>

            <div className="cal-form-row">
              <label htmlFor="cal-ev-source">{t("Calendar source")}</label>
              <EditorCalendarPicker
                id="cal-ev-source"
                ariaLabel={t("Calendar source")}
                disabled={readOnly || !canMoveCalendar || selectableCalendars.length <= 1}
                value={calendarId}
                calendars={selectableCalendars}
                defaultCalendarId={defaultCalendarId}
                onChange={setCalendarId}
                onSetDefaultCalendar={onSetDefaultCalendar}
              />
            </div>

            {isEdit && !readOnly && !canMoveCalendar && (
              <p className="cal-dialog-note">
                {t("Moving recurring events to another calendar is not supported yet.")}
              </p>
            )}

            <div className="cal-form-row">
              <span>{t("Color")}</span>
              <EditorColorPicker
                disabled={readOnly}
                colorOverride={colorOverride}
                calendarBaseColor={calendarBaseColor}
                eventStyle={eventStyle}
                eventSaturation={eventSaturation}
                eventLightness={eventLightness}
                onChange={setColorOverride}
              />
            </div>

            <div className="cal-form-row">
              <label htmlFor="cal-ev-allday">{t("All-day")}</label>
              <Switch
                id="cal-ev-allday"
                disabled={readOnly}
                checked={isAllDay}
                onCheckedChange={(checked) => {
                  setIsAllDay(checked);
                  if (checked && endDate < startDate) {
                    setEndDate(startDate);
                  }
                }}
              />
            </div>

            <div className="cal-form-row">
              <label htmlFor="cal-ev-start-date">{t(isAllDay ? "Start date" : "Start")}</label>
              <div className="cal-datetime-inputs">
                <EditorDatePicker
                  id="cal-ev-start-date"
                  disabled={readOnly}
                  value={startDate}
                  ariaLabel={t(isAllDay ? "Start date" : "Start")}
                  onChange={(next) => {
                    setStartDate(next);
                    shiftEndByDuration(next, startTime);
                  }}
                />
                {!isAllDay && (
                  <EditorTimePicker
                    disabled={readOnly}
                    use24Hour={use24Hour}
                    ariaLabel={t("Start")}
                    value={startTime}
                    onChange={(nextTime) => {
                      setStartTime(nextTime);
                      shiftEndByDuration(startDate, nextTime);
                    }}
                  />
                )}
              </div>
            </div>

            <div className="cal-form-row">
              <label htmlFor="cal-ev-end-date">{t(isAllDay ? "End date" : "End")}</label>
              <div className="cal-datetime-inputs">
                <EditorDatePicker
                  id="cal-ev-end-date"
                  disabled={readOnly}
                  minDate={startDate}
                  value={endDate}
                  ariaLabel={t(isAllDay ? "End date" : "End")}
                  onChange={(next) => setEndDate(next)}
                />
                {!isAllDay && (
                  <EditorTimePicker
                    disabled={readOnly}
                    use24Hour={use24Hour}
                    ariaLabel={t("End")}
                    value={endTime}
                    startMinutesForDuration={
                      endDate === startDate ? timeStrToMinutes(startTime) : null
                    }
                    onChange={(nextTime) => setEndTime(nextTime)}
                  />
                )}
              </div>
            </div>

            {!isAllDay && <p className="cal-dialog-note">{t("Event time zone")}: {timeZoneLabel(effectiveTz, locale)}</p>}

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

            {repeatPreset === "custom" && isEdit && initial.event.rrule && (
              <p className="cal-dialog-note cal-rrule-note">{initial.event.rrule}</p>
            )}

            {repeatPreset !== "none" && repeatPreset !== "custom" && (
              <div className="cal-form-row">
                <label htmlFor="cal-ev-until">{t("End repeat")}</label>
                <div className="cal-datetime-inputs">
                  <EditorDatePicker
                    id="cal-ev-until"
                    disabled={readOnly}
                    minDate={startDate}
                    value={untilDate}
                    placeholder={t("Never")}
                    ariaLabel={t("End repeat")}
                    onChange={(next) => setUntilDate(next)}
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
                value={readOnly ? text(location) : location}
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
                value={readOnly ? text(noteBody) : noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
            </div>

            {(!readOnly || tags.length > 0 || eventProps.length > 0) && (
              <div className="cal-form-row cal-form-row-top">
                <span>{t("Tags")}</span>
                <EventTagsField
                  tags={tags}
                  props={eventProps}
                  availableTags={availableTags}
                  readOnly={readOnly}
                  onChange={(nextTags, nextProps) => {
                    setTags(nextTags);
                    setEventProps(nextProps);
                  }}
                />
              </div>
            )}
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
          </fieldset>
        </form>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
