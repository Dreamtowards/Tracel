import { useMemo } from "react";
import { useViewerTimeZone } from "@tracel/calendar/display-time-zone";

export default function IslandClock({ now, onOpenTimeline }: { now: number; onOpenTimeline: () => void }) {
  const { viewerTz } = useViewerTimeZone();
  const formats = useMemo(() => ({
    clock: new Intl.DateTimeFormat("zh-CN", { timeZone: viewerTz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    date: new Intl.DateTimeFormat("zh-CN", { timeZone: viewerTz, month: "long", day: "numeric" }),
    weekday: new Intl.DateTimeFormat("zh-CN", { timeZone: viewerTz, weekday: "short" }),
  }), [viewerTz]);

  return <div className="island-clockline" onDoubleClick={onOpenTimeline}>
    <time dateTime={new Date(now).toISOString()}>{formats.clock.format(now)}</time>
    <span className="island-date">{formats.date.format(now)}</span>
    <span className="island-weekday">{formats.weekday.format(now)}</span>
  </div>;
}
