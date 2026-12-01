import { useEffect, useRef, useState } from "react";
import { Battery, Headphones, Volume2, VolumeX, X } from "lucide-react";
import {
  detectEvents,
  eventBaseline,
  type EventBaseline,
  type IslandEvent,
} from "./automatic";
import type { MediaSnapshot } from "./mediaModel";
import type { IslandSnapshot } from "./model";

export function useTransientEvent(
  media: MediaSnapshot | null,
  snapshot: IslandSnapshot | null,
  enabled: boolean,
) {
  const baseline = useRef<EventBaseline | null>(null);
  const [event, setEvent] = useState<IslandEvent | null>(null);
  const next = eventBaseline(media, snapshot, Date.now());
  const signature = JSON.stringify(next);
  useEffect(() => {
    const events = detectEvents(baseline.current, next, media, Date.now());
    baseline.current = next;
    if (enabled && !document.hidden && events.length) setEvent(events.at(-1)!);
    if (!enabled) setEvent(null);
  }, [signature, enabled]);
  useEffect(() => {
    if (!event) return;
    const timer = setTimeout(
      () => setEvent(null),
      Math.max(0, event.at + 3200 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [event]);
  useEffect(() => {
    const reset = () => {
      baseline.current = null;
      setEvent(null);
    };
    document.addEventListener("visibilitychange", reset);
    return () => document.removeEventListener("visibilitychange", reset);
  }, []);
  return { event, dismiss: () => setEvent(null) };
}
export default function TransientEvent({
  event,
  onDismiss,
}: {
  event: IslandEvent;
  onDismiss: () => void;
}) {
  const Icon =
    event.kind === "power"
      ? Battery
      : event.kind === "device"
        ? Headphones
        : event.value === 0
          ? VolumeX
          : Volume2;
  return (
    <div className="island-transient" role="status" aria-live="polite">
      <Icon size={16} aria-hidden="true" />
      <div>
        <span title={event.title}>{event.title}</span>
        {event.value !== null && (
          <progress max={100} value={event.value} aria-label="系统音量" />
        )}
      </div>
      <button aria-label="关闭临时提示" onClick={onDismiss}>
        <X size={12} />
      </button>
    </div>
  );
}
