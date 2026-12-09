import { desktopZh as baseDesktopZh } from "@tracel/timeline/desktop/messages.zh";
import { calendarZh } from "@tracel/calendar/messages.zh";
import { tasksZh } from "./tasks/messages.zh";
import { worldTimeZh } from "./worldtime/messages.zh";

export const desktopZh: Readonly<Record<string, string>> = {
  ...baseDesktopZh,
  ...calendarZh,
  ...tasksZh,
  ...worldTimeZh,
  "Open in new window": "在新窗口打开",
  "Back to main window": "回到主窗口",
  "Could not open window": "无法打开窗口",
  "Could not return to main window": "无法回到主窗口",
  "Music visualizer": "音乐可视化",
  "Visualizer": "可视化",
};
