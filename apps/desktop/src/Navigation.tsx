import Navigation, {
  type Page as BasePage,
} from "@tracel/timeline/desktop/Navigation";
import {
  Activity,
  CalendarDays,
  ListTodo,
  Globe,
  Gauge,
  Database,
  Wrench,
  Volume2,
  AudioLines,
  Settings,
} from "lucide-react";
import type { ComponentProps } from "react";
export type Page = BasePage | "calendar" | "tasks" | "worldtime" | "quota" | "island" | "visualizer";
function IslandIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <rect x="2.5" y="7" width="19" height="10" rx="5" />
    </svg>
  );
}
const items = [
  {
    page: "timeline" as const,
    label: "Timeline explorer",
    text: "Timeline",
    Icon: Activity,
  },
  { page: "quota" as const, label: "AI quota", text: "AI quota", Icon: Gauge },
  {
    page: "calendar" as const,
    label: "Calendar",
    text: "Calendar",
    Icon: CalendarDays,
  },
  {
    page: "tasks" as const,
    label: "Google Tasks",
    text: "Google Tasks",
    Icon: ListTodo,
  },
  {
    page: "worldtime" as const,
    label: "World time",
    text: "World time",
    Icon: Globe,
  },
  {
    page: "island" as const,
    label: "灵动岛",
    text: "灵动岛",
    Icon: IslandIcon,
  },
  {
    page: "metrics" as const,
    label: "Data sources",
    text: "Data sources",
    Icon: Database,
  },
  {
    page: "utilities" as const,
    label: "Utilities",
    text: "Utilities",
    Icon: Wrench,
  },
  { page: "audio" as const, label: "Audio", text: "Audio", Icon: Volume2 },
  {
    page: "visualizer" as const,
    label: "Music visualizer",
    text: "Visualizer",
    Icon: AudioLines,
  },
  {
    page: "settings" as const,
    label: "Settings",
    text: "Settings",
    Icon: Settings,
  },
];
export default function DesktopNavigation(
  props: ComponentProps<typeof Navigation<Page>>,
) {
  return <Navigation<Page> {...props} items={items} />;
}
