import CalendarView from "@tracel/calendar";
import "@tracel/calendar/styles.css";
import { useMemo } from "react";
import { createDesktopCalendarBackend } from "./calendarBackend";

export default function CalendarPage() {
  const backend = useMemo(() => createDesktopCalendarBackend(), []);
  return (
    <div className="local-calendar-page">
      <CalendarView backend={backend} />
    </div>
  );
}
