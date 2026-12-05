import { useI18n } from "@tracel/timeline";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import { Calendar } from "@tracel/timeline/desktop/components/ui/Calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@tracel/timeline/desktop/components/ui/Popover";
import { Select } from "@tracel/timeline/desktop/components/ui/Select";
import { Switch } from "@tracel/timeline/desktop/components/ui/Switch";
import { CalendarDays, Check, ChevronDown, Clock, RotateCcw, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { enUS, zhCN } from "react-day-picker/locale";
import {
  EVENT_COLORS,
  type CalendarEvent,
  type CalendarSource,
  type EventCardStyle,
  type EventDraft,
} from "./model";
import { buildRRuleFromPreset, detectRepeatPreset, repeatUntilDate, type RepeatPreset } from "./editorRecurrence";
import {
  DEFAULT_EVENT_LIGHTNESS,
  DEFAULT_EVENT_SATURATION,
  adjustHexColor,
  allDayExclusiveToInclusive,
  allDayInclusiveToExclusive,
  formatClock,
  formatDateKey,
  formatDurationShort,
  getContrastTextColor,
  getLocalTimeZone,
  getZonedParts,
  parseDateKey,
  parseFlexibleTime,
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

const TIME_SLOTS_15M = Array.from({ length: 96 }, (_, i) => {
  const totalMins = i * 15;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return {
    value: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
    hour: h,
    minute: m,
    totalMins,
  };
});

function dateKeyToLocalDate(key: string): Date {
  const { year, month, day } = parseDateKey(key);
  return new Date(year, month - 1, day);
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

function timeStrToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function formatDateButtonLabel(dateKey: string, locale: string): string {
  const p = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(p.year, p.month - 1, p.day, 12));
  const intlLocale = locale.startsWith("zh") ? "zh-CN" : "en-US";
  const weekday = new Intl.DateTimeFormat(intlLocale, {
    timeZone: "UTC",
    weekday: "short",
  }).format(dt);
  return `${p.year}.${String(p.month).padStart(2, "0")}.${String(p.day).padStart(2, "0")} ${weekday}`;
}

function EditorDatePicker({
  id,
  value,
  minDate,
  disabled,
  placeholder,
  ariaLabel,
  onChange,
}: {
  id?: string;
  value: string;
  minDate?: string;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel: string;
  onChange: (dateKey: string) => void;
}) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const selected = value ? dateKeyToLocalDate(value) : undefined;
  const minLocal = minDate ? dateKeyToLocalDate(minDate) : undefined;
  const [month, setMonth] = useState<Date>(() => selected ?? minLocal ?? new Date());

  useEffect(() => {
    if (open) {
      setMonth(selected ?? minLocal ?? new Date());
    }
  }, [open, value, minDate]);

  return (
    <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          className="cal-picker-trigger cal-date-trigger"
          disabled={disabled}
          aria-label={ariaLabel}
        >
          <CalendarDays size={13} className="cal-picker-icon" />
          <span className={value ? undefined : "cal-picker-placeholder"}>
            {value ? formatDateButtonLabel(value, locale) : (placeholder ?? "")}
          </span>
          <ChevronDown size={12} className="cal-picker-caret" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="cal-date-popover" align="start">
        <Calendar
          locale={locale.startsWith("zh") ? zhCN : enUS}
          mode="single"
          weekStartsOn={1}
          selected={selected}
          month={month}
          onMonthChange={setMonth}
          disabled={minLocal ? { before: minLocal } : undefined}
          formatters={{
            formatCaption: (date) =>
              `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}`,
          }}
          onSelect={(day) => {
            if (!day) return;
            onChange(formatDateKey(day.getFullYear(), day.getMonth() + 1, day.getDate()));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function EditorTimePicker({
  value,
  disabled,
  use24Hour,
  ariaLabel,
  startMinutesForDuration,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  use24Hour: boolean;
  ariaLabel: string;
  startMinutesForDuration?: number | null;
  onChange: (timeStr: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [draftInput, setDraftInput] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  const [h, m] = value.split(":").map(Number);
  const displayLabel = formatClock(
    Number.isFinite(h) ? h : 0,
    Number.isFinite(m) ? m : 0,
    use24Hour,
  );

  useEffect(() => {
    if (!open) return;
    setDraftInput(displayLabel);
    const raf = window.requestAnimationFrame(() => {
      const list = listRef.current;
      if (!list) return;
      const active = list.querySelector<HTMLButtonElement>('[data-active="true"]');
      if (active) {
        list.scrollTop = Math.max(0, active.offsetTop - list.clientHeight / 2 + active.offsetHeight / 2);
      } else {
        const mins = timeStrToMinutes(value);
        const approxIdx = Math.max(0, Math.min(95, Math.round(mins / 15)));
        list.scrollTop = Math.max(0, approxIdx * 28 - list.clientHeight / 2);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, displayLabel, value]);

  const commitDraft = (closeOnCommit: boolean) => {
    const parsed = parseFlexibleTime(draftInput);
    if (parsed) {
      onChange(parsed);
      if (closeOnCommit) setOpen(false);
      return true;
    }
    return false;
  };

  return (
    <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="cal-picker-trigger cal-time-trigger"
          disabled={disabled}
          aria-label={ariaLabel}
        >
          <Clock size={13} className="cal-picker-icon" />
          <span>{displayLabel}</span>
          <ChevronDown size={12} className="cal-picker-caret" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="cal-time-popover" align="start">
        <input
          type="text"
          className="cal-time-custom-input"
          aria-label={t("Select time")}
          placeholder={use24Hour ? "09:30" : "9:30 AM"}
          value={draftInput}
          onChange={(e) => setDraftInput(e.target.value)}
          onBlur={() => {
            if (draftInput.trim() !== displayLabel.trim()) {
              commitDraft(false);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              commitDraft(true);
            }
          }}
        />
        <div ref={listRef} className="cal-time-list" role="listbox" aria-label={ariaLabel}>
          {TIME_SLOTS_15M.map((slot) => {
            const isActive = slot.value === value;
            const slotLabel = formatClock(slot.hour, slot.minute, use24Hour);
            const durMins =
              startMinutesForDuration != null && slot.totalMins > startMinutesForDuration
                ? slot.totalMins - startMinutesForDuration
                : null;
            return (
              <button
                key={slot.value}
                type="button"
                role="option"
                aria-selected={isActive}
                data-active={isActive ? "true" : undefined}
                className={`cal-time-option${isActive ? " active" : ""}`}
                onClick={() => {
                  onChange(slot.value);
                  setOpen(false);
                }}
              >
                <span>{slotLabel}</span>
                {durMins !== null && (
                  <small className="cal-time-dur">{formatDurationShort(durMins)}</small>
                )}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function EventEditorDialog({
  initial,
  calendars,
  use24Hour = true,
  eventStyle = "solid",
  eventSaturation = DEFAULT_EVENT_SATURATION,
  eventLightness = DEFAULT_EVENT_LIGHTNESS,
  onSave,
  onDelete,
  onClose,
}: {
  initial: EventEditorInitial | null;
  calendars: readonly CalendarSource[];
  use24Hour?: boolean;
  eventStyle?: EventCardStyle;
  eventSaturation?: number;
  eventLightness?: number;
  onSave: (draft: EventDraft, existing?: Extract<EventEditorInitial, { mode: "edit" }>) => void;
  onDelete: (existing: Extract<EventEditorInitial, { mode: "edit" }>) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const viewerTz = getLocalTimeZone();

  const [title, setTitle] = useState("");
  const [calendarId, setCalendarId] = useState("");
  const [colorOverride, setColorOverride] = useState<string | null>(null);
  const [colorOpen, setColorOpen] = useState(false);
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
    if (!initial) return;
    setColorOpen(false);
    if (initial.mode === "create") {
      setTitle("");
      setCalendarId(initial.calendarId);
      setColorOverride(null);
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
      setColorOverride(ev.colorOverride ?? null);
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
      setUntilDate(repeatUntilDate(ev.rrule, ev.timezone || viewerTz));
      setLocation(ev.location ?? "");
      setDescription(ev.description ?? "");
    }
  }, [initial, viewerTz]);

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
    () => calendars.find((c) => c.id === calendarId) ?? (initial?.mode === "edit" ? initial.calendar : undefined),
    [calendars, calendarId, initial],
  );

  if (!initial) return null;

  const isEdit = initial.mode === "edit";
  const readOnly = isEdit && initial.calendar.readOnly;
  const writableCalendars = calendars.filter((c) => !c.readOnly);
  const canMoveCalendar =
    !isEdit || (!initial.event.rrule && !initial.isRecurringInstance);
  const selectableCalendars = isEdit
    ? canMoveCalendar
      ? writableCalendars.filter((c) => c.provider === initial.calendar.provider && c.accountId === initial.calendar.accountId)
      : calendars.filter((c) => c.id === calendarId)
    : writableCalendars;
  const effectiveTz = isEdit ? initial.event.timezone || viewerTz : viewerTz;

  const calendarBaseColor = selectedCalendar?.color ?? "#5b9bd5";
  const effectiveRawColor = colorOverride ?? calendarBaseColor;
  const hasCustomColor =
    Boolean(colorOverride) && colorOverride!.toLowerCase() !== calendarBaseColor.toLowerCase();
  const displayDotColor =
    eventStyle === "solid"
      ? adjustHexColor(effectiveRawColor, eventSaturation, eventLightness)
      : effectiveRawColor;
  const activeColorPreset = EVENT_COLORS.find(
    (c) => c.hex.toLowerCase() === effectiveRawColor.toLowerCase(),
  );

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
    if (readOnly) return;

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
          description: description.trim() || null,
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
        description: description.trim() || null,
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
          <div className="cal-dialog-header">
            <h2 id="cal-editor-title">{t(isEdit ? "Edit event" : "New event")}</h2>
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
                disabled={readOnly || !canMoveCalendar || selectableCalendars.length <= 1}
                value={calendarId}
                onValueChange={setCalendarId}
                options={selectableCalendars.map((c) => ({
                  value: c.id,
                  label: c.name,
                }))}
              />
            </div>

            {isEdit && !readOnly && !canMoveCalendar && (
              <p className="cal-dialog-note">
                {t("Moving recurring events to another calendar is not supported yet.")}
              </p>
            )}

            <div className="cal-form-row">
              <span>{t("Color")}</span>
              <Popover open={colorOpen} onOpenChange={(next) => !readOnly && setColorOpen(next)}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="cal-picker-trigger cal-color-trigger"
                    disabled={readOnly}
                    aria-label={t("Color")}
                  >
                    <span className="cal-color-trigger-main">
                      <span className="cal-color-swatch" style={{ backgroundColor: displayDotColor }} />
                      <span>
                        {hasCustomColor
                          ? (activeColorPreset?.name ?? effectiveRawColor)
                          : t("Calendar default")}
                      </span>
                    </span>
                    <ChevronDown size={12} className="cal-picker-caret" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="cal-editor-color-popover" align="start">
                  <div className="cal-event-color-grid" role="group" aria-label={t("Color")}>
                    {EVENT_COLORS.map((c) => {
                      const isActive = effectiveRawColor.toLowerCase() === c.hex.toLowerCase();
                      const isCalendarDefault = c.hex.toLowerCase() === calendarBaseColor.toLowerCase();
                      const swatchBg =
                        eventStyle === "solid"
                          ? adjustHexColor(c.hex, eventSaturation, eventLightness)
                          : c.hex;
                      return (
                        <button
                          key={c.hex}
                          type="button"
                          className={`cal-editor-color-dot${isActive ? " active" : ""}`}
                          aria-label={c.name}
                          title={c.name}
                          style={{
                            backgroundColor: swatchBg,
                            color: getContrastTextColor(swatchBg),
                          }}
                          onClick={() => {
                            setColorOverride(isCalendarDefault ? null : c.hex);
                            setColorOpen(false);
                          }}
                        >
                          {isActive && <Check size={11} strokeWidth={3} />}
                        </button>
                      );
                    })}
                  </div>
                  {hasCustomColor && (
                    <button
                      type="button"
                      className="cal-editor-color-reset"
                      onClick={() => {
                        setColorOverride(null);
                        setColorOpen(false);
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>{t("Reset to calendar color")}</span>
                    </button>
                  )}
                </PopoverContent>
              </Popover>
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
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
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
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
