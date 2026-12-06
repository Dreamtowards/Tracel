import { useI18n } from "@tracel/timeline";
import { Check, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fixedTimeZone } from "./fixedTimeZones";
import {
  FIXED_UTC_OFFSETS,
  formatUtcOffsetLabel,
  getCityCoordinates,
  getLaneDefaultTitle,
  getTimeZoneOffsetMinutes,
  searchTimeZoneCatalog,
} from "./timeZoneCatalog";
import { WorldTimeZoneMap } from "./WorldTimeZoneMap";
import "./timezonePicker.css";

export type TimeZoneSelectionMode = "city" | "offset";

export interface TimeZonePickerPanelProps {
  open: boolean;
  nowMs: number;
  selectedTimeZone?: string | null;
  disabledTimeZones?: ReadonlySet<string>;
  systemTimeZone?: string;
  showFollowComputer?: boolean;
  showLiveTime?: boolean;
  hourFormat?: "24h" | "12h";
  initialMode?: TimeZoneSelectionMode;
  onSelect: (timeZone: string | null) => void;
}

export function TimeZonePickerPanel({
  open,
  nowMs,
  selectedTimeZone,
  disabledTimeZones,
  systemTimeZone,
  showFollowComputer = false,
  showLiveTime = true,
  hourFormat = "24h",
  initialMode,
  onSelect,
}: TimeZonePickerPanelProps) {
  const { t, locale } = useI18n();
  const [mode, setMode] = useState<TimeZoneSelectionMode>(
    () =>
      initialMode ??
      (selectedTimeZone && fixedTimeZone(selectedTimeZone) ? "offset" : "city"),
  );
  const [query, setQuery] = useState("");
  const [offsetHourFilter, setOffsetHourFilter] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hoveredOffsetMinutes, setHoveredOffsetMinutes] = useState<number | null>(
    null,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setOffsetHourFilter(null);
      setActiveIndex(0);
      setHoveredOffsetMinutes(null);
      return;
    }
    if (mode === "city") {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
      return () => window.clearTimeout(timer);
    }
  }, [open, mode]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, offsetHourFilter, mode]);

  const priorityZones = useMemo(() => {
    const list: string[] = [];
    if (selectedTimeZone && !fixedTimeZone(selectedTimeZone)) {
      list.push(selectedTimeZone);
    }
    if (systemTimeZone) {
      list.push(systemTimeZone);
    }
    return list;
  }, [selectedTimeZone, systemTimeZone]);

  const results = useMemo(() => {
    if (!open || mode !== "city") return [];
    return searchTimeZoneCatalog(query, locale, nowMs, {
      hourFormat,
      offsetHourFilter,
      limit: 80,
      priorityZones,
    });
  }, [open, mode, query, locale, nowMs, hourFormat, offsetHourFilter, priorityZones]);

  useEffect(() => {
    if (mode !== "city" || !listRef.current) return;
    const activeEl = listRef.current.children[activeIndex] as
      | HTMLElement
      | undefined;
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, mode]);

  const activeCityItem =
    mode === "city" && results.length > 0 ? results[activeIndex] : undefined;

  const fallbackZone = selectedTimeZone ?? systemTimeZone ?? null;
  const mapOffsetMinutes = useMemo(() => {
    if (mode === "offset") {
      if (hoveredOffsetMinutes !== null) return hoveredOffsetMinutes;
      if (selectedTimeZone && fixedTimeZone(selectedTimeZone)) {
        return fixedTimeZone(selectedTimeZone)!.hours * 60;
      }
      return fallbackZone ? getTimeZoneOffsetMinutes(fallbackZone, nowMs) : null;
    }
    if (activeCityItem) return activeCityItem.offsetMinutes;
    if (offsetHourFilter !== null) return offsetHourFilter * 60;
    return fallbackZone ? getTimeZoneOffsetMinutes(fallbackZone, nowMs) : null;
  }, [
    mode,
    hoveredOffsetMinutes,
    selectedTimeZone,
    fallbackZone,
    nowMs,
    activeCityItem,
    offsetHourFilter,
  ]);

  const mapCoords = useMemo(() => {
    if (mode === "offset") return null;
    if (activeCityItem) return activeCityItem.coords;
    return fallbackZone ? getCityCoordinates(fallbackZone) : null;
  }, [mode, activeCityItem, fallbackZone]);

  const mapLabel = useMemo(() => {
    if (mode === "offset") {
      if (hoveredOffsetMinutes !== null) return undefined;
      if (selectedTimeZone && fixedTimeZone(selectedTimeZone)) {
        return fixedTimeZone(selectedTimeZone)!.label;
      }
      return undefined;
    }
    if (activeCityItem) return activeCityItem.title;
    return fallbackZone ? getLaneDefaultTitle(fallbackZone, locale) : undefined;
  }, [
    mode,
    hoveredOffsetMinutes,
    selectedTimeZone,
    activeCityItem,
    fallbackZone,
    locale,
  ]);

  const handleSelectCity = (timeZone: string) => {
    if (disabledTimeZones?.has(timeZone)) return;
    onSelect(timeZone);
  };

  const handleMapSelectHour = (hour: number) => {
    if (mode === "offset") {
      const fixed = FIXED_UTC_OFFSETS.find((entry) => entry.hours === hour);
      if (fixed && !disabledTimeZones?.has(fixed.timeZone)) {
        onSelect(fixed.timeZone);
      }
      return;
    }
    setOffsetHourFilter((prev) => (prev === hour ? null : hour));
  };

  return (
    <div
      className="tzp-panel"
      onKeyDown={(event) => {
        if (mode !== "city" || results.length === 0) return;
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setActiveIndex((prev) => (prev + 1) % results.length);
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setActiveIndex(
            (prev) => (prev - 1 + results.length) % results.length,
          );
        } else if (event.key === "Enter") {
          event.preventDefault();
          const chosen = results[activeIndex];
          if (chosen) handleSelectCity(chosen.timeZone);
        }
      }}
    >
      <div className="tzp-sidebar">
        {showFollowComputer && systemTimeZone && (
          <button
            type="button"
            className="tzp-follow-btn"
            aria-pressed={selectedTimeZone === null}
            onClick={() => onSelect(null)}
          >
            <span>
              {t("Follow computer")}
              <small>{getLaneDefaultTitle(systemTimeZone, locale)}</small>
            </span>
            {selectedTimeZone === null && <Check size={14} />}
          </button>
        )}

        <div
          className="tzp-modes"
          role="tablist"
          aria-label={t("Time zone selection mode")}
        >
          {(
            [
              ["city", "By city"],
              ["offset", "By UTC offset"],
            ] as const
          ).map(([choice, label]) => (
            <button
              key={choice}
              type="button"
              role="tab"
              aria-selected={mode === choice}
              className={mode === choice ? "active" : undefined}
              onClick={() => setMode(choice)}
            >
              {t(label)}
            </button>
          ))}
        </div>

        {mode === "city" ? (
          <>
            <div className="tzp-search-row">
              <div className="tzp-search-wrap">
                <Search
                  size={13}
                  className="tzp-search-icon"
                  aria-hidden="true"
                />
                <input
                  ref={inputRef}
                  type="search"
                  className="tzp-search-input"
                  aria-label={t("Search time zones")}
                  placeholder={t("Search city, UTC offset, or IANA code...")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              {offsetHourFilter !== null && (
                <button
                  type="button"
                  className="tzp-filter-chip"
                  title={t("Clear filter")}
                  onClick={() => setOffsetHourFilter(null)}
                >
                  <span>{formatUtcOffsetLabel(offsetHourFilter * 60)}</span>
                  <X size={11} />
                </button>
              )}
            </div>

            <div
              ref={listRef}
              className="tzp-list"
              role="listbox"
              aria-label={t("Time zones")}
            >
              {results.map((item, idx) => {
                const isDisabled =
                  disabledTimeZones?.has(item.timeZone) ?? false;
                const isSelected = selectedTimeZone === item.timeZone;
                const highlighted = idx === activeIndex;
                return (
                  <button
                    key={item.timeZone}
                    type="button"
                    role="option"
                    aria-selected={highlighted || isSelected}
                    aria-disabled={isDisabled}
                    className={`tzp-item${highlighted ? " highlighted" : ""}${isSelected ? " selected" : ""}${isDisabled ? " added" : ""}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelectCity(item.timeZone)}
                  >
                    <div className="tzp-item-main">
                      <span className="tzp-item-title">{item.title}</span>
                      <span className="tzp-item-meta">{item.metaLine}</span>
                    </div>
                    <div className="tzp-item-right">
                      {showLiveTime && (
                        <span className="tzp-item-time">{item.liveTime}</span>
                      )}
                      {(isSelected || isDisabled) && (
                        <span className="tzp-item-check" aria-hidden="true">
                          <Check size={13} strokeWidth={2.2} />
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              {results.length === 0 && (
                <div className="tzp-empty">{t("No time zones found")}</div>
              )}
            </div>
          </>
        ) : (
          <div
            className="tzp-offset-grid"
            role="group"
            aria-label={t("UTC offsets")}
            onMouseLeave={() => setHoveredOffsetMinutes(null)}
          >
            {FIXED_UTC_OFFSETS.map((entry) => {
              const isDisabled = disabledTimeZones?.has(entry.timeZone) ?? false;
              const isSelected = selectedTimeZone === entry.timeZone;
              return (
                <button
                  key={entry.timeZone}
                  type="button"
                  disabled={isDisabled}
                  aria-pressed={isSelected || isDisabled}
                  className={`tzp-offset-chip${isSelected ? " selected" : ""}${isDisabled ? " added" : ""}`}
                  onMouseEnter={() =>
                    setHoveredOffsetMinutes(entry.hours * 60)
                  }
                  onClick={() => onSelect(entry.timeZone)}
                >
                  <span>{entry.label}</span>
                  {(isSelected || isDisabled) && (
                    <Check size={11} strokeWidth={2.2} />
                  )}
                </button>
              );
            })}
          </div>
        )}

        <p className="tzp-help">
          {t(
            mode === "offset"
              ? "Fixed hours, without daylight saving time. Other offsets are available by city."
              : "City time zones adjust automatically for daylight saving time.",
          )}
        </p>
      </div>

      <div className="tzp-map-pane">
        <WorldTimeZoneMap
          activeOffsetMinutes={mapOffsetMinutes}
          activeCoords={mapCoords}
          activeLabel={mapLabel}
          filterOffsetHour={mode === "city" ? offsetHourFilter : null}
          hintText={t("Click map to filter by UTC offset")}
          onSelectOffsetHour={handleMapSelectHour}
        />
      </div>
    </div>
  );
}
