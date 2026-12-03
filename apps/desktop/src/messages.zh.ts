import { desktopZh as baseDesktopZh } from "@tracel/timeline/desktop/messages.zh";
import { calendarZh } from "@tracel/calendar/messages.zh";

export const desktopZh: Readonly<Record<string, string>> = {
  ...baseDesktopZh,
  ...calendarZh,
};
