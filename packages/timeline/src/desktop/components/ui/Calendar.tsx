import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { DayPicker, type DayPickerProps } from "react-day-picker";
import "react-day-picker/style.css";

export function Calendar({ components, className, ...props }: DayPickerProps) {
  return (
    <DayPicker
      showOutsideDays
      {...props}
      className={className ? `ui-calendar ${className}` : "ui-calendar"}
      components={{
        Chevron: ({ orientation }) => {
          if (orientation === "left") return <ChevronLeft size={14} strokeWidth={2} />;
          if (orientation === "right") return <ChevronRight size={14} strokeWidth={2} />;
          if (orientation === "up") return <ChevronUp size={14} strokeWidth={2} />;
          return <ChevronDown size={14} strokeWidth={2} />;
        },
        ...components,
      }}
    />
  );
}
