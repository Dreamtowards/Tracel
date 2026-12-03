import { useEffect, useRef, type MouseEventHandler, type PointerEventHandler } from "react";
import { frameQueue } from "./frameQueue";
import { clampRange, zoomRange, type Range } from "./model";
import { constrainOverviewRange } from "./overview";

/** Shared wheel zoom, Shift-wheel pan and middle-button drag pan for overview strips. */
export function useOverviewNavigation({
  interactive,
  bounds,
  view,
  archive,
  onBoundsChange,
}: {
  interactive: boolean;
  bounds: Range;
  view: Range;
  archive: Range;
  onBoundsChange?: (bounds: Range) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef({ bounds, view, archive, onBoundsChange });
  current.current = { bounds, view, archive, onBoundsChange };
  const drag = useRef<{ x: number; bounds: Range } | null>(null);
  const dragFrames = useRef<ReturnType<typeof frameQueue> | null>(null);
  if (!dragFrames.current) dragFrames.current = frameQueue();

  useEffect(() => () => dragFrames.current?.clear(), []);

  useEffect(() => {
    if (!interactive) return;
    const element = host.current!;
    const frames = frameQueue();
    let pending: Range | null = null;
    const wheel = (event: WheelEvent) => {
      if (event.buttons) return;
      event.preventDefault();
      const state = current.current;
      const range = pending ?? state.bounds;
      const rect = element.getBoundingClientRect();
      const span = range.end - range.start;
      const anchor = range.start + Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * span;
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        const delta = ((event.deltaX || event.deltaY) / rect.width) * span;
        pending = clampRange({ start: range.start + delta, end: range.end + delta }, state.archive);
      } else {
        pending = zoomRange(range, Math.exp(Math.max(-150, Math.min(150, event.deltaY)) * 0.004), anchor, state.archive);
      }
      pending = constrainOverviewRange(pending, state.view, state.archive);
      frames.schedule(() => {
        const latest = current.current;
        const next = constrainOverviewRange(pending!, latest.view, latest.archive);
        pending = null;
        latest.bounds = next;
        latest.onBoundsChange?.(next);
      });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      frames.clear();
      element.removeEventListener("wheel", wheel);
    };
  }, [interactive]);

  const onMouseDown: MouseEventHandler<HTMLDivElement> = (event) => {
    if (interactive && event.button === 1) event.preventDefault();
  };

  const onPointerDown: PointerEventHandler<HTMLDivElement> = (event) => {
    if (!interactive || event.button !== 1) return;
    event.preventDefault();
    drag.current = { x: event.clientX, bounds: current.current.bounds };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const panTo = (clientX: number, rect: DOMRect) => {
    const active = drag.current;
    if (!active) return;
    const state = current.current;
    const span = active.bounds.end - active.bounds.start;
    const delta = ((clientX - active.x) / Math.max(1, rect.width)) * span;
    const next = constrainOverviewRange(
      clampRange({ start: active.bounds.start - delta, end: active.bounds.end - delta }, state.archive),
      state.view,
      state.archive,
    );
    state.onBoundsChange?.(next);
  };

  const onPointerMove: PointerEventHandler<HTMLDivElement> = (event) => {
    if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const clientX = event.clientX;
    dragFrames.current?.schedule(() => panTo(clientX, rect));
  };

  const endPan: PointerEventHandler<HTMLDivElement> = (event) => {
    if (!drag.current) return;
    dragFrames.current?.flush();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    drag.current = null;
  };

  return {
    host,
    handlers: {
      onMouseDown,
      onPointerDown,
      onPointerMove,
      onPointerUp: endPan,
      onPointerCancel: () => {
        dragFrames.current?.clear();
        drag.current = null;
      },
      onLostPointerCapture: () => {
        dragFrames.current?.clear();
        drag.current = null;
      },
    },
  };
}
