"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Maximize2, X } from "lucide-react";
import s from "../home.module.css";
import type { Screenshot } from "./homeData";

type LightboxContextValue = {
  open: (shot: Screenshot, trigger?: HTMLElement | null) => void;
};

const LightboxContext = createContext<LightboxContextValue | null>(null);

export function useLightbox() {
  const ctx = useContext(LightboxContext);
  if (!ctx) {
    throw new Error("useLightbox must be used inside LightboxProvider");
  }
  return ctx;
}

export function ScreenshotFrame({
  shot,
  priority = false,
  className,
}: {
  shot: Screenshot;
  priority?: boolean;
  className?: string;
}) {
  const { open } = useLightbox();
  const src = `/images/${shot.name}.webp`;

  return (
    <button
      type="button"
      className={className ? `${s.shot} ${className}` : s.shot}
      onClick={(e) => open(shot, e.currentTarget)}
      aria-label={`放大预览：${shot.alt}`}
    >
      <img
        src={src}
        width={shot.width}
        height={shot.height}
        alt={shot.alt}
        loading={priority ? undefined : "lazy"}
        fetchPriority={priority ? "high" : undefined}
      />
      <span className={s.enlarge} aria-hidden="true">
        <Maximize2 size={14} />
      </span>
    </button>
  );
}

export function LightboxProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState<Screenshot | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const close = useCallback(() => {
    setActive(null);
    const trigger = triggerRef.current;
    triggerRef.current = null;
    if (trigger && trigger.isConnected) {
      requestAnimationFrame(() => trigger.focus());
    }
  }, []);

  const open = useCallback((shot: Screenshot, trigger?: HTMLElement | null) => {
    triggerRef.current = trigger ?? null;
    setActive(shot);
  }, []);

  useEffect(() => {
    if (!active) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active, close]);

  const activeSrc = active ? `/images/${active.name}.webp` : null;

  return (
    <LightboxContext.Provider value={{ open }}>
      {children}
      {active && activeSrc ? (
        <div
          className={s.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={active.alt}
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div className={s.lightboxDialog}>
            <div className={s.lightboxHeader}>
              <p className={s.lightboxCaption}>{active.alt}</p>
              <div className={s.lightboxActions}>
                <a
                  className={s.lightboxActionLink}
                  href={activeSrc}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>查看原图</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
                <button
                  ref={closeBtnRef}
                  type="button"
                  className={s.lightboxClose}
                  onClick={close}
                  aria-label="关闭预览"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className={s.lightboxBody}>
              <img
                src={activeSrc}
                width={active.width}
                height={active.height}
                alt={active.alt}
              />
            </div>
          </div>
        </div>
      ) : null}
    </LightboxContext.Provider>
  );
}
