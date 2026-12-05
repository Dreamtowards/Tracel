import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { useMemo } from "react";
import { DayPicker, type ChevronProps, type DayPickerProps } from "react-day-picker";
import "react-day-picker/style.css";

function CalendarChevron({ orientation }: ChevronProps) {
  if (orientation === "left") return <ChevronLeft size={14} strokeWidth={2} />;
  if (orientation === "right") return <ChevronRight size={14} strokeWidth={2} />;
  if (orientation === "up") return <ChevronUp size={14} strokeWidth={2} />;
  return <ChevronDown size={14} strokeWidth={2} />;
}

export function Calendar({ components, className, ...props }: DayPickerProps) {
  const mergedComponents = useMemo(
    () => ({ Chevron: CalendarChevron, ...components }),
    [components],
  );
  return (
    <DayPicker
      showOutsideDays
      {...props}
      className={className ? `ui-calendar ${className}` : "ui-calendar"}
      components={mergedComponents}
    />
  );
}
