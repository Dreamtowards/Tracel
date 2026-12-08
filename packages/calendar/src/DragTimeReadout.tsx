import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";

const GAP = 6;

export function DragTimeReadout({
  anchorRef,
  scrollRef,
  time,
  duration,
}: {
  anchorRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  time: string;
  duration: string;
}) {
  const readoutRef = useRef<HTMLDivElement>(null);
  const updatePosition = useCallback(() => {
    const readout = readoutRef.current;
    const anchor = anchorRef.current;
    const scrollArea = scrollRef.current;
    if (!readout) return;
    if (!anchor || !scrollArea) {
      readout.style.visibility = "hidden";
      return;
    }

    const card = anchor.getBoundingClientRect();
    const viewport = scrollArea.getBoundingClientRect();
    const headerBottom = scrollArea.querySelector(".cal-sticky-top")?.getBoundingClientRect().bottom ?? viewport.top;
    const { width, height } = readout.getBoundingClientRect();
    const minLeft = Math.max(0, viewport.left) + GAP;
    const minTop = Math.max(0, viewport.top, headerBottom) + GAP;
    const maxLeft = Math.min(window.innerWidth, viewport.right) - width - GAP;
    const maxTop = Math.min(window.innerHeight, viewport.bottom) - height - GAP;
    const left = Math.max(minLeft, Math.min(maxLeft, card.left));
    const sideTop = Math.max(minTop, Math.min(maxTop, card.bottom - height));
    const choices = [
      { left, top: card.bottom + GAP },
      { left: card.right + GAP, top: sideTop },
      { left: card.left - width - GAP, top: sideTop },
      { left, top: card.top - height - GAP },
    ].filter((position) => (
      position.left >= minLeft && position.left <= maxLeft &&
      position.top >= minTop && position.top <= maxTop
    ));

    const neighbors = Array.from(scrollArea.querySelectorAll(".cal-day-col .cal-event:not(.is-dragging)"))
      .filter((event) => event !== anchor)
      .map((event) => event.getBoundingClientRect());
    const position = choices.find((choice) => !neighbors.some((event) => (
      choice.left < event.right && choice.left + width > event.left &&
      choice.top < event.bottom && choice.top + height > event.top
    ))) ?? choices[0] ?? { left, top: sideTop };

    readout.style.left = `${position.left}px`;
    readout.style.top = `${position.top}px`;
    readout.style.visibility = "visible";
  }, [anchorRef, scrollRef]);

  useLayoutEffect(() => updatePosition());
  useEffect(() => {
    const scrollArea = scrollRef.current;
    scrollArea?.addEventListener("scroll", updatePosition, { passive: true });
    window.addEventListener("resize", updatePosition);
    return () => {
      scrollArea?.removeEventListener("scroll", updatePosition);
      window.removeEventListener("resize", updatePosition);
    };
  }, [scrollRef, updatePosition]);

  return createPortal(
    <div ref={readoutRef} className="cal-drag-readout" aria-hidden="true">
      <strong>{time}</strong>
      <span>{duration}</span>
    </div>,
    document.body,
  );
}
