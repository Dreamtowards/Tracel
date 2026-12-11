import { useI18n } from "@tracel/timeline";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import {
  AlignLeft,
  Calendar as CalendarIcon,
  Clock,
  MapPin,
  Maximize2,
  Repeat,
  Strikethrough,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { selectableEventCalendars } from "./editorCalendars";
import { useCalendarPrivacy } from "./CalendarPrivacy";
import {
  formatEventDescription,
  parseEventDescription,
  parseEventTitle,
  toggleEventTitleStrike,
  type EventPropEntry,
} from "./eventAnnotations";
import { EventTagsField } from "./EventTagsField";
import {
  EditorCalendarPicker,
  EditorColorPicker,
  EditorDatePicker,
  EditorTimePicker,
  formatDateButtonLabel,
  localInputsToMs,
  msToLocalInputs,
  timeStrToMinutes,
  type EventAnchorRect,
} from "./EventFields";
import type { CalendarSource, EventCardStyle, EventDraft, ExpandedEventInstance } from "./model";
import {
  DEFAULT_EVENT_LIGHTNESS,
  DEFAULT_EVENT_SATURATION,
  allDayExclusiveToInclusive,
  allDayInclusiveToExclusive,
  formatClock,
} from "./time";

export interface QuickDraftOverride {
  calendarId: string;
  title: string;
  colorOverride: string | null;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  location: string;
  description: string;
}

export function EventQuickPopover({
  initial,
  calendars,
  availableTags = [],
  defaultCalendarId = null,
  onSetDefaultCalendar,
  anchorRect,
  use24Hour,
  eventStyle,
  eventSaturation = DEFAULT_EVENT_SATURATION,
  eventLightness = DEFAULT_EVENT_LIGHTNESS,
  onSave,
  onQuickColorChange,
  onQuickToggleStrike,
  onDelete,
  onExpandMore,
  onClose,
  onDraftChange,
  movedTimeRange,
  saving = false,
}: {
  initial:
    | { mode: "edit"; instance: ExpandedEventInstance }
    | { mode: "create"; draft: EventDraft; calendar: CalendarSource };
  calendars: readonly CalendarSource[];
  availableTags?: readonly string[];
  defaultCalendarId?: string | null;
  onSetDefaultCalendar?: (calendarId: string | null) => void;
  anchorRect: EventAnchorRect;
  use24Hour: boolean;
  eventStyle: EventCardStyle;
  eventSaturation?: number;
  eventLightness?: number;
  onSave: (draft: EventDraft) => void;
  onQuickColorChange?: (color: string | null) => void;
  onQuickToggleStrike?: (nextTitle: string) => void;
  onDelete?: () => void;
  onExpandMore: (override?: QuickDraftOverride) => void;
  onClose: () => void;
  onDraftChange?: (draft: EventDraft) => void;
  movedTimeRange?: { startMs: number; endMs: number };
  saving?: boolean;
}) {
  const { t, locale } = useI18n();
  const { text } = useCalendarPrivacy();
  const popoverRef = useRef<HTMLDivElement>(null);
  const isCreate = initial.mode === "create";
  const ev = initial.mode === "edit" ? initial.instance.event : initial.draft;
  const display = initial.mode === "edit" ? initial.instance : initial.draft;
  const originalCalendar = initial.mode === "edit" ? initial.instance.calendar : initial.calendar;
  const [calendarId, setCalendarId] = useState(ev.calendarId);
  const cal = calendars.find((calendar) => calendar.id === calendarId) ?? originalCalendar;
  const readOnly = originalCalendar.readOnly;
  const selectableCalendars = selectableEventCalendars(calendars, initial.mode === "edit"
    ? { calendar: originalCalendar, isRecurring: Boolean(ev.rrule) || initial.instance.isRecurringInstance }
    : undefined);
  const effectiveTz = ev.timezone || originalCalendar.timezone;

  const initialInputs = (() => {
    if (ev.isAllDay && display.startDate && display.endDate) {
      return {
        startDate: display.startDate,
        endDate: allDayExclusiveToInclusive(display.endDate),
        startTime: "09:00",
        endTime: "10:00",
      };
    }
    const s = msToLocalInputs(display.startMs, effectiveTz);
    const e = msToLocalInputs(display.endMs, effectiveTz);
    return {
      startDate: s.date,
      startTime: s.time,
      endDate: e.date,
      endTime: e.time,
    };
  })();

  const [title, setTitle] = useState(ev.title === "(Untitled)" ? "" : ev.title);
  const [colorOverride, setColorOverride] = useState<string | null>(ev.colorOverride ?? null);
  const [startDate, setStartDate] = useState(initialInputs.startDate);
  const [startTime, setStartTime] = useState(initialInputs.startTime);
  const [endDate, setEndDate] = useState(initialInputs.endDate);
  const [endTime, setEndTime] = useState(initialInputs.endTime);
  const [location, setLocation] = useState(ev.location ?? "");
  const initialParsedDesc = parseEventDescription(ev.description);
  const [noteBody, setNoteBody] = useState(initialParsedDesc.body);
  const [tags, setTags] = useState<string[]>(initialParsedDesc.tags);
  const [eventProps, setEventProps] = useState<EventPropEntry[]>(initialParsedDesc.props);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: anchorRect.right + 10, top: anchorRect.top });

  useEffect(() => {
    const parsedDesc = parseEventDescription(ev.description);
    setTitle(ev.title === "(Untitled)" ? "" : ev.title);
    setCalendarId(ev.calendarId);
    setColorOverride(ev.colorOverride ?? null);
    setStartDate(initialInputs.startDate);
    setStartTime(initialInputs.startTime);
    setEndDate(initialInputs.endDate);
    setEndTime(initialInputs.endTime);
    setLocation(ev.location ?? "");
    setNoteBody(parsedDesc.body);
    setTags(parsedDesc.tags);
    setEventProps(parsedDesc.props);
  }, [
    initial.mode === "edit" ? initial.instance.instanceKey : initial.draft,
    ev.title,
    ev.calendarId,
    ev.colorOverride,
    ev.location,
    ev.description,
    initialInputs.startDate,
    initialInputs.startTime,
    initialInputs.endDate,
    initialInputs.endTime,
  ]);

  useEffect(() => {
    if (!movedTimeRange) return;
    const start = msToLocalInputs(movedTimeRange.startMs, effectiveTz);
    const end = msToLocalInputs(movedTimeRange.endMs, effectiveTz);
    setStartDate(start.date);
    setStartTime(start.time);
    setEndDate(end.date);
    setEndTime(end.time);
  }, [movedTimeRange, effectiveTz]);

  const serializedDescription = useMemo(
    () => formatEventDescription(noteBody, tags, eventProps),
    [noteBody, tags, eventProps],
  );
  const parsedTitle = useMemo(() => parseEventTitle(title), [title]);
  const origTitle = ev.title === "(Untitled)" ? "" : ev.title;
  const origDesc = ev.description?.trim() || null;
  const isDirty =
    calendarId !== ev.calendarId ||
    title !== origTitle ||
    (colorOverride ?? null) !== (ev.colorOverride ?? null) ||
    startDate !== initialInputs.startDate ||
    endDate !== initialInputs.endDate ||
    (!ev.isAllDay &&
      (startTime !== initialInputs.startTime || endTime !== initialInputs.endTime)) ||
    location !== (ev.location ?? "") ||
    (serializedDescription ?? null) !== origDesc;

  const updatePosition = () => {
    const el = popoverRef.current;
    const width = el?.offsetWidth || 320;
    const height = el?.offsetHeight || 260;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 12;

    let left = anchorRect.right + 10;
    if (left + width > vw - pad) {
      const leftAlt = anchorRect.left - width - 10;
      left = leftAlt >= pad ? leftAlt : Math.max(pad, Math.min(vw - width - pad, anchorRect.left));
    }
    const top = Math.max(pad, Math.min(vh - height - pad, anchorRect.top - 6));
    setPos({ left, top });
  };

  useLayoutEffect(() => {
    updatePosition();
  }, [anchorRect, isCreate, isDirty, ev.isAllDay, readOnly, location, noteBody, tags, eventProps]);

  useEffect(() => {
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [anchorRect]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (target.closest("[data-radix-popper-content-wrapper]")) return;
      if (target.closest(".cal-event, .cal-allday-bar")) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const shiftEndByDuration = (nextStartDate: string, nextStartTime: string) => {
    if (ev.isAllDay) {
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

  const draft = useMemo<EventDraft>(() => {
    const normalizedColor =
      colorOverride && colorOverride.toLowerCase() !== cal.color.toLowerCase()
        ? colorOverride
        : null;

    if (ev.isAllDay) {
      const safeEndInc = endDate < startDate ? startDate : endDate;
      const exclusiveEnd = allDayInclusiveToExclusive(safeEndInc);
      const startMs = Date.parse(`${startDate}T00:00:00Z`) - 14 * 3_600_000;
      const endMs = Date.parse(`${exclusiveEnd}T00:00:00Z`) + 14 * 3_600_000;
      return {
        calendarId,
        title: title.trim() || "(Untitled)",
        description: serializedDescription,
        location: location.trim() || null,
        isAllDay: true,
        startMs,
        endMs,
        startDate,
        endDate: exclusiveEnd,
        timezone: effectiveTz,
        rrule: ev.rrule,
        colorOverride: normalizedColor,
      };
    }

    const startMs = localInputsToMs(startDate, startTime, effectiveTz);
    let endMs = localInputsToMs(endDate, endTime, effectiveTz);
    if (endMs <= startMs) {
      endMs = startMs + 3_600_000;
    }
    return {
      calendarId,
      title: title.trim() || "(Untitled)",
      description: serializedDescription,
      location: location.trim() || null,
      isAllDay: false,
      startMs,
      endMs,
      startDate: null,
      endDate: null,
      timezone: effectiveTz,
      rrule: ev.rrule,
      colorOverride: normalizedColor,
    };
  }, [title, colorOverride, startDate, startTime, endDate, endTime, location, serializedDescription, calendarId, ev.isAllDay, ev.rrule, cal.color, effectiveTz]);

  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);

  const handleSave = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!readOnly && !saving) onSave(draft);
  };

  const formatReadOnlyTime = () => {
    const startLabel = formatDateButtonLabel(initialInputs.startDate, locale);
    if (ev.isAllDay) {
      if (initialInputs.endDate === initialInputs.startDate) {
        return `${startLabel} · ${t("All-day")}`;
      }
      return `${startLabel} – ${formatDateButtonLabel(initialInputs.endDate, locale)} · ${t("All-day")}`;
    }
    const [sh, sm] = initialInputs.startTime.split(":").map(Number);
    const [eh, em] = initialInputs.endTime.split(":").map(Number);
    const sTime = formatClock(sh, sm, use24Hour);
    const eTime = formatClock(eh, em, use24Hour);
    if (initialInputs.startDate === initialInputs.endDate) {
      return `${startLabel} · ${sTime} – ${eTime}`;
    }
    return `${startLabel} ${sTime} – ${formatDateButtonLabel(initialInputs.endDate, locale)} ${eTime}`;
  };

  const node = (
    <div
      ref={popoverRef}
      className="desktop-overlay cal-quick-popover"
      role="dialog"
      aria-label={isCreate ? t("New event") : text(ev.title)}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
    >
      <form onSubmit={handleSave}>
        <fieldset className="cal-event-fieldset" disabled={saving}>
        <div className="cal-quick-head">
          <div className="cal-quick-head-actions">
            {!readOnly && (
              <Button
                variant="ghost"
                className={`cal-icon-btn${parsedTitle.struck ? " active" : ""}`}
                title={t(parsedTitle.struck ? "Remove strikethrough" : "Strike through")}
                aria-label={t(parsedTitle.struck ? "Remove strikethrough" : "Strike through")}
                aria-pressed={parsedTitle.struck}
                onClick={() => {
                  const nextTitle = toggleEventTitleStrike(title);
                  setTitle(nextTitle);
                  if (!isCreate && !isDirty) {
                    onQuickToggleStrike?.(nextTitle);
                  }
                }}
              >
                <Strikethrough size={13} />
              </Button>
            )}
            <Button
              variant="ghost"
              className="cal-icon-btn"
              title={t("More options")}
              aria-label={t("More options")}
              onClick={() =>
                onExpandMore(
                  isDirty
                    ? {
                        calendarId,
                        title,
                        colorOverride,
                        startDate,
                        startTime,
                        endDate,
                        endTime,
                        location,
                        description: serializedDescription ?? "",
                      }
                    : undefined,
                )
              }
            >
              <Maximize2 size={13} />
            </Button>
            {!readOnly && !isCreate && (
              <Button
                variant="ghost"
                className="cal-icon-btn cal-quick-delete"
                title={t("Delete")}
                aria-label={t("Delete")}
                onClick={onDelete}
              >
                <Trash2 size={13} />
              </Button>
            )}
            <Button
              variant="ghost"
              className="cal-icon-btn"
              title={t("Close")}
              aria-label={t("Close")}
              onClick={onClose}
            >
              <X size={14} />
            </Button>
          </div>
        </div>

        <div className="cal-quick-body">
          <div className="cal-quick-row cal-quick-title-row">
            <EditorColorPicker
              compact
              disabled={readOnly}
              colorOverride={colorOverride}
              calendarBaseColor={cal.color}
              eventStyle={eventStyle}
              eventSaturation={eventSaturation}
              eventLightness={eventLightness}
              onChange={(nextColor) => {
                setColorOverride(nextColor);
                if (!isCreate && !isDirty) {
                  onQuickColorChange?.(nextColor);
                }
              }}
            />
            {readOnly ? (
              <h3 className={`cal-quick-readonly-title${parsedTitle.struck ? " is-struck" : ""}`}>
                {text(parsedTitle.displayTitle)}
              </h3>
            ) : (
              <input
                type="text"
                className={`cal-quick-title-input${parsedTitle.struck ? " is-struck" : ""}`}
                autoFocus={isCreate}
                placeholder={t("Add title")}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            )}
          </div>

          <div className="cal-quick-row">
            <Clock size={13} className="cal-quick-icon" />
            {readOnly ? (
              <span className="cal-quick-text">{formatReadOnlyTime()}</span>
            ) : (
              <div className="cal-quick-datetime">
                <div className="cal-quick-datetime-line">
                  <EditorDatePicker
                    className="cal-quick-picker"
                    value={startDate}
                    ariaLabel={t(ev.isAllDay ? "Start date" : "Start")}
                    onChange={(next) => {
                      setStartDate(next);
                      shiftEndByDuration(next, startTime);
                    }}
                  />
                  {!ev.isAllDay && (
                    <EditorTimePicker
                      className="cal-quick-picker"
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
                <div className="cal-quick-datetime-line">
                  <EditorDatePicker
                    className="cal-quick-picker"
                    minDate={startDate}
                    value={endDate}
                    ariaLabel={t(ev.isAllDay ? "End date" : "End")}
                    onChange={(next) => setEndDate(next)}
                  />
                  {!ev.isAllDay ? (
                    <EditorTimePicker
                      className="cal-quick-picker"
                      use24Hour={use24Hour}
                      ariaLabel={t("End")}
                      value={endTime}
                      startMinutesForDuration={
                        endDate === startDate ? timeStrToMinutes(startTime) : null
                      }
                      onChange={(nextTime) => setEndTime(nextTime)}
                    />
                  ) : (
                    <span className="cal-quick-allday-badge">{t("All-day")}</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {ev.rrule && (
            <div className="cal-quick-row">
              <Repeat size={13} className="cal-quick-icon" />
              <span className="cal-quick-muted">{ev.rrule}</span>
            </div>
          )}

          {(readOnly ? Boolean(ev.location) : true) && (
            <div className="cal-quick-row">
              <MapPin size={13} className="cal-quick-icon" />
              {readOnly ? (
                <span className="cal-quick-text">{text(ev.location!)}</span>
              ) : (
                <input
                  type="text"
                  className="cal-quick-inline-input"
                  placeholder={t("Add location")}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                />
              )}
            </div>
          )}

          {(readOnly ? Boolean(noteBody) : true) && (
            <div className="cal-quick-row cal-quick-row-top">
              <AlignLeft size={13} className="cal-quick-icon" />
              {readOnly ? (
                <p className="cal-quick-desc">{text(noteBody)}</p>
              ) : (
                <textarea
                  rows={2}
                  className="cal-quick-inline-textarea"
                  placeholder={t("Add notes")}
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      handleSave();
                    }
                  }}
                />
              )}
            </div>
          )}

          {(!readOnly || tags.length > 0 || eventProps.length > 0) && (
            <div className="cal-quick-row cal-quick-row-top">
              <Tag size={13} className="cal-quick-icon" />
              <EventTagsField
                compact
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

          <div className="cal-quick-row">
            <CalendarIcon size={13} className="cal-quick-icon" />
            <EditorCalendarPicker
              id="cal-quick-calendar"
              ariaLabel={t("Calendar source")}
              value={calendarId}
              calendars={selectableCalendars}
              disabled={readOnly || selectableCalendars.length <= 1}
              defaultCalendarId={defaultCalendarId}
              onChange={setCalendarId}
              onSetDefaultCalendar={onSetDefaultCalendar}
            />
          </div>
        </div>

        <div className="cal-quick-footer">
          <Button
            variant="ghost"
            className="cal-mini-btn"
            onClick={() =>
              onExpandMore(
                isDirty
                  ? {
                      calendarId,
                      title,
                      colorOverride,
                      startDate,
                      startTime,
                      endDate,
                      endTime,
                      location,
                      description: serializedDescription ?? "",
                    }
                  : undefined,
              )
            }
          >
            {t("More options")}
          </Button>
          <div className="cal-footer-spacer" />
          {!readOnly && (isCreate || isDirty) && (
            <>
              <Button variant="ghost" className="cal-mini-btn" onClick={onClose}>
                {t("Cancel")}
              </Button>
              <Button type="submit" variant="secondary" className="cal-mini-btn cal-primary-btn">
                {t("Save")}
              </Button>
            </>
          )}
        </div>
        </fieldset>
      </form>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(node, document.body) : node;
}
