import { useI18n } from "@tracel/timeline";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@tracel/timeline/desktop/components/ui/Popover";
import { Check, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../components/ui/Button";
import { FIXED_UTC_OFFSETS, searchTimeZoneCatalog } from "./catalog";
import type { HourFormat } from "./model";

type AddMode = "cities" | "offsets";

export function TimeZoneAddPopover({
  existingZones,
  nowMs,
  hourFormat,
  onAdd,
  triggerVariant = "secondary",
  triggerLabel,
}: {
  existingZones: Set<string>;
  nowMs: number;
  hourFormat: HourFormat;
  onAdd: (timeZone: string) => void;
  triggerVariant?: "ghost" | "secondary";
  triggerLabel?: string;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AddMode>("cities");
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(
    () => searchTimeZoneCatalog(query, locale, nowMs, hourFormat, 60),
    [query, locale, nowMs, hourFormat],
  );

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, mode]);

  useEffect(() => {
    if (mode !== "cities" || !listRef.current) return;
    const activeEl = listRef.current.children[activeIndex] as HTMLElement | undefined;
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, mode]);

  const handleSelect = (timeZone: string) => {
    if (existingZones.has(timeZone)) return;
    onAdd(timeZone);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant={triggerVariant}
          className="wt-add-btn"
          aria-label={t("Add time zone")}
        >
          <Plus size={14} strokeWidth={2} />
          <span>{triggerLabel ?? t("Add time zone")}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="wt-add-popover"
        align="start"
        aria-label={t("Add time zone")}
        onKeyDown={(event) => {
          if (mode !== "cities" || results.length === 0) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActiveIndex((prev) => (prev + 1) % results.length);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
          } else if (event.key === "Enter") {
            event.preventDefault();
            const chosen = results[activeIndex];
            if (chosen) handleSelect(chosen.timeZone);
          }
        }}
      >
        <div className="wt-add-tabs" role="tablist" aria-label={t("Time zone selection mode")}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "cities"}
            className={mode === "cities" ? "active" : ""}
            onClick={() => setMode("cities")}
          >
            {t("By city")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "offsets"}
            className={mode === "offsets" ? "active" : ""}
            onClick={() => setMode("offsets")}
          >
            {t("By UTC offset")}
          </button>
        </div>

        {mode === "cities" ? (
          <>
            <div className="wt-add-search-wrap">
              <Search size={13} className="wt-add-search-icon" aria-hidden="true" />
              <input
                ref={inputRef}
                type="search"
                className="wt-add-search"
                placeholder={t("Search city, country, or UTC offset...")}
                aria-label={t("Search time zones")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <div
              ref={listRef}
              className="wt-add-list"
              role="listbox"
              aria-label={t("Time zones")}
            >
              {results.map((item, idx) => {
                const added = existingZones.has(item.timeZone);
                const highlighted = idx === activeIndex;
                return (
                  <button
                    key={item.timeZone}
                    type="button"
                    role="option"
                    aria-selected={highlighted}
                    aria-disabled={added}
                    className={`wt-add-item${highlighted ? " highlighted" : ""}${added ? " added" : ""}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelect(item.timeZone)}
                  >
                    <div className="wt-add-item-main">
                      <span className="wt-add-item-title">{item.title}</span>
                      <span className="wt-add-item-sub">
                        {item.subtitle} · {item.offsetText}
                        {item.abbr !== item.offsetText ? ` (${item.abbr})` : ""}
                      </span>
                    </div>
                    <div className="wt-add-item-right">
                      <span className="wt-add-item-time">{item.liveTime}</span>
                      {added && (
                        <span className="wt-add-item-badge" aria-label={t("Added")}>
                          <Check size={12} strokeWidth={2.2} />
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              {results.length === 0 && (
                <div className="wt-add-empty">{t("No time zones found")}</div>
              )}
            </div>
          </>
        ) : (
          <div className="wt-offset-grid" role="group" aria-label={t("UTC offsets")}>
            {FIXED_UTC_OFFSETS.map((entry) => {
              const added = existingZones.has(entry.timeZone);
              return (
                <button
                  key={entry.timeZone}
                  type="button"
                  disabled={added}
                  aria-pressed={added}
                  className={`wt-offset-chip${added ? " added" : ""}`}
                  onClick={() => handleSelect(entry.timeZone)}
                >
                  <span>{entry.label}</span>
                  {added && <Check size={11} strokeWidth={2.2} />}
                </button>
              );
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
