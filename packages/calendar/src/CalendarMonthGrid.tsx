import { useI18n } from "@tracel/timeline";
import { Calendar } from "@tracel/timeline/desktop/components/ui/Calendar";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { createContext, useContext, useMemo, useState } from "react";
import type { CaptionLabelProps, WeekNumberProps } from "react-day-picker";
import { enUS, zhCN } from "react-day-picker/locale";

const CalendarCaptionContext = createContext<{
  label: string;
  onOpenMonths: () => void;
} | null>(null);

function CalendarCaptionLabel(props: CaptionLabelProps) {
  const ctx = useContext(CalendarCaptionContext);
  if (!ctx) return <span {...props} />;
  return (
    <button type="button" className="cal-caption-btn" onClick={ctx.onOpenMonths}>
      <span>{ctx.label}</span>
      <ChevronDown size={11} />
    </button>
  );
}

function CalendarWeekNumber({ week, ...thProps }: WeekNumberProps) {
  return (
    <th {...thProps}>
      <span className="cal-mini-weeknum">{week.weekNumber}</span>
    </th>
  );
}

const CALENDAR_COMPONENTS = {
  CaptionLabel: CalendarCaptionLabel,
  WeekNumber: CalendarWeekNumber,
};

function formatCaptionLabel(date: Date) {
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}`;
}

const CALENDAR_FORMATTERS = {
  formatCaption: formatCaptionLabel,
};

const ZH_MONTHS = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function CalendarMonthGrid({
  selected,
  month,
  onMonthChange,
  onSelectDate,
  showWeekNumber = false,
  minDate,
  today = new Date(),
}: {
  selected?: Date;
  month: Date;
  onMonthChange: (next: Date) => void;
  onSelectDate: (day: Date) => void;
  showWeekNumber?: boolean;
  minDate?: Date;
  today?: Date;
}) {
  const { locale } = useI18n();
  const [mode, setMode] = useState<"days" | "months" | "years">("days");
  const isZh = locale.startsWith("zh");
  const now = today;
  const viewYear = month.getFullYear();
  const viewMonth = month.getMonth();
  const [decadeStart, setDecadeStart] = useState(() => Math.floor(viewYear / 12) * 12);
  const captionContextValue = useMemo(
    () => ({
      label: `${viewYear}.${String(viewMonth + 1).padStart(2, "0")}`,
      onOpenMonths: () => setMode("months"),
    }),
    [viewYear, viewMonth],
  );

  if (mode === "years") {
    const years = Array.from({ length: 12 }, (_, i) => decadeStart + i);
    return (
      <div className="cal-ym-picker">
        <div className="cal-ym-header">
          <button
            type="button"
            className="cal-caption-btn"
            onClick={() => setMode("months")}
          >
            <span>{`${decadeStart} – ${decadeStart + 11}`}</span>
          </button>
          <div className="cal-ym-nav">
            <button
              type="button"
              className="cal-ym-nav-btn"
              aria-label="Previous years"
              onClick={() => setDecadeStart((y) => y - 12)}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="cal-ym-nav-btn"
              aria-label="Next years"
              onClick={() => setDecadeStart((y) => y + 12)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
        <div className="cal-ym-grid">
          {years.map((y) => {
            const isActive = y === viewYear;
            const isCurrent = y === now.getFullYear();
            return (
              <button
                key={y}
                type="button"
                className={`cal-ym-cell${isActive ? " active" : ""}${isCurrent ? " current" : ""}`}
                onClick={() => {
                  onMonthChange(new Date(y, viewMonth, 1));
                  setMode("months");
                }}
              >
                {y}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (mode === "months") {
    const labels = isZh ? ZH_MONTHS : EN_MONTHS;
    return (
      <div className="cal-ym-picker">
        <div className="cal-ym-header">
          <button
            type="button"
            className="cal-caption-btn"
            onClick={() => {
              setDecadeStart(Math.floor(viewYear / 12) * 12);
              setMode("years");
            }}
          >
            <span>{viewYear}</span>
            <ChevronDown size={11} />
          </button>
          <div className="cal-ym-nav">
            <button
              type="button"
              className="cal-ym-nav-btn"
              aria-label="Previous year"
              onClick={() => onMonthChange(new Date(viewYear - 1, viewMonth, 1))}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="cal-ym-nav-btn"
              aria-label="Next year"
              onClick={() => onMonthChange(new Date(viewYear + 1, viewMonth, 1))}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
        <div className="cal-ym-grid">
          {labels.map((label, idx) => {
            const isActive = idx === viewMonth;
            const isCurrent = viewYear === now.getFullYear() && idx === now.getMonth();
            return (
              <button
                key={label}
                type="button"
                className={`cal-ym-cell${isActive ? " active" : ""}${isCurrent ? " current" : ""}`}
                onClick={() => {
                  onMonthChange(new Date(viewYear, idx, 1));
                  setMode("days");
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <CalendarCaptionContext.Provider value={captionContextValue}>
      <Calendar
        today={today}
        locale={isZh ? zhCN : enUS}
        mode="single"
        weekStartsOn={1}
        showWeekNumber={showWeekNumber}
        selected={selected}
        month={month}
        onMonthChange={onMonthChange}
        disabled={minDate ? { before: minDate } : undefined}
        formatters={CALENDAR_FORMATTERS}
        components={CALENDAR_COMPONENTS}
        onSelect={(day) => {
          if (!day) return;
          onSelectDate(day);
        }}
      />
    </CalendarCaptionContext.Provider>
  );
}
