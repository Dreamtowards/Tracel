import { useI18n } from "@tracel/timeline";
import { Calendar } from "@tracel/timeline/desktop/components/ui/Calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@tracel/timeline/desktop/components/ui/Popover";
import { CalendarDays, Check, ChevronDown, Clock, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { enUS, zhCN } from "react-day-picker/locale";
import { EVENT_COLORS, type EventCardStyle } from "./model";
import {
  DEFAULT_EVENT_LIGHTNESS,
  DEFAULT_EVENT_SATURATION,
  adjustHexColor,
  formatClock,
  formatDateKey,
  formatDurationShort,
  getContrastTextColor,
  getZonedParts,
  parseDateKey,
  parseFlexibleTime,
  zonedPartsToUtcMs,
} from "./time";

export interface EventAnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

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

export function dateKeyToLocalDate(key: string): Date {
  const { year, month, day } = parseDateKey(key);
  return new Date(year, month - 1, day);
}

export function msToLocalInputs(ms: number, tz: string): { date: string; time: string } {
  const p = getZonedParts(ms, tz);
  return {
    date: formatDateKey(p.year, p.month, p.day),
    time: `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`,
  };
}

export function localInputsToMs(dateStr: string, timeStr: string, tz: string): number {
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

export function timeStrToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function formatDateButtonLabel(dateKey: string, locale: string): string {
  const p = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(p.year, p.month - 1, p.day, 12));
  const intlLocale = locale.startsWith("zh") ? "zh-CN" : "en-US";
  const weekday = new Intl.DateTimeFormat(intlLocale, {
    timeZone: "UTC",
    weekday: "short",
  }).format(dt);
  return `${p.year}.${String(p.month).padStart(2, "0")}.${String(p.day).padStart(2, "0")} ${weekday}`;
}

export function EditorDatePicker({
  id,
  value,
  minDate,
  disabled,
  placeholder,
  ariaLabel,
  className = "",
  onChange,
}: {
  id?: string;
  value: string;
  minDate?: string;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel: string;
  className?: string;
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
          className={`cal-picker-trigger cal-date-trigger ${className}`.trim()}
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

export function EditorTimePicker({
  value,
  disabled,
  use24Hour,
  ariaLabel,
  startMinutesForDuration,
  className = "",
  onChange,
}: {
  value: string;
  disabled?: boolean;
  use24Hour: boolean;
  ariaLabel: string;
  startMinutesForDuration?: number | null;
  className?: string;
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
          className={`cal-picker-trigger cal-time-trigger ${className}`.trim()}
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

export function EditorColorPicker({
  colorOverride,
  calendarBaseColor,
  disabled,
  compact = false,
  eventStyle = "solid",
  eventSaturation = DEFAULT_EVENT_SATURATION,
  eventLightness = DEFAULT_EVENT_LIGHTNESS,
  onChange,
}: {
  colorOverride: string | null;
  calendarBaseColor: string;
  disabled?: boolean;
  compact?: boolean;
  eventStyle?: EventCardStyle;
  eventSaturation?: number;
  eventLightness?: number;
  onChange: (nextColorOverride: string | null) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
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

  return (
    <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        {compact ? (
          <button
            type="button"
            className="cal-quick-color-btn"
            disabled={disabled}
            title={
              hasCustomColor
                ? (activeColorPreset?.name ?? effectiveRawColor)
                : t("Calendar default")
            }
            aria-label={t("Color")}
          >
            <span className="cal-color-swatch" style={{ backgroundColor: displayDotColor }} />
          </button>
        ) : (
          <button
            type="button"
            className="cal-picker-trigger cal-color-trigger"
            disabled={disabled}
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
        )}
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
                  onChange(isCalendarDefault ? null : c.hex);
                  setOpen(false);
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
              onChange(null);
              setOpen(false);
            }}
          >
            <RotateCcw size={12} />
            <span>{t("Reset to calendar color")}</span>
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
