import { useId, useMemo, useState } from "react";
import { useI18n } from "@tracel/timeline";
import { Popover, PopoverContent, PopoverTrigger } from "@tracel/timeline/desktop/components/ui/Popover";
import { Check } from "lucide-react";
import { getTimeZoneShortOffset } from "./time";
import { fixedTimeZone, fixedTimeZones, timeZoneLabel } from "./fixedTimeZones";

type SelectionMode = "offset" | "city";

export function TimeZonePicker({ value, systemTimeZone, nowMs, onChange }: {
  value: string | null; systemTimeZone: string; nowMs: number; onChange: (value: string | null) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<SelectionMode>(() => value && !fixedTimeZone(value) ? "city" : "offset");
  const modeId = useId();
  const timeZone = value ?? systemTimeZone;
  const offset = getTimeZoneShortOffset(timeZone, new Date(nowMs));
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" className="cal-timezone-trigger" aria-label={t("Display time zone")} title={`${t("Display time zone")}: ${timeZoneLabel(timeZone)} (${offset})`}>
        {offset.includes(":") ? offset.replace("GMT", "") : offset}
      </button>
    </PopoverTrigger>
    <PopoverContent className="cal-timezone-popover" aria-label={t("Display time zone")}>
      <strong>{t("Display time zone")}</strong>
      <button type="button" className="cal-timezone-option" aria-pressed={value === null} onClick={() => { onChange(null); setOpen(false); }}>
        <span>{t("Follow computer")}<small>{timeZoneLabel(systemTimeZone)}</small></span>{value === null && <Check size={14} />}
      </button>
      <div className="cal-timezone-modes" role="radiogroup" aria-label={t("Time zone selection mode")}>
        {([ ["offset", "By UTC offset"], ["city", "By city"] ] as const).map(([choice, label]) => <label key={choice}>
          <input type="radio" name={modeId} value={choice} checked={mode === choice} onChange={() => setMode(choice)} />
          <span>{t(label)}</span>
        </label>)}
      </div>
      {open && (mode === "offset"
        ? <div className="cal-timezone-offsets" role="group" aria-label={t("UTC offsets")}>
          {fixedTimeZones.map(option => <button key={option.timeZone} type="button" className="cal-timezone-option cal-timezone-offset" aria-pressed={value === option.timeZone} onClick={() => { onChange(option.timeZone); setOpen(false); }}>{option.label}</button>)}
        </div>
        : <CityTimeZoneOptions value={value} systemTimeZone={systemTimeZone} nowMs={nowMs} onChange={next => { onChange(next); setOpen(false); }} />)}
      <p className="cal-timezone-help">{t(mode === "offset"
        ? "Fixed hours, without daylight saving time. Other offsets are available by city."
        : "City time zones adjust automatically for daylight saving time.")}</p>
    </PopoverContent>
  </Popover>;
}

function CityTimeZoneOptions({ value, systemTimeZone, nowMs, onChange }: {
  value: string | null; systemTimeZone: string; nowMs: number; onChange: (value: string | null) => void;
}) {
  const { t, locale } = useI18n();
  const [search, setSearch] = useState("");
  const options = useMemo(() => {
    const zones = [...new Set([...(value && !fixedTimeZone(value) ? [value] : []), systemTimeZone, "UTC", ...Intl.supportedValuesOf("timeZone")])];
    const date = new Date(nowMs);
    return zones.map(zone => {
      const offset = getTimeZoneShortOffset(zone, date);
      const name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: "longGeneric" })
        .formatToParts(date).find(part => part.type === "timeZoneName")!.value;
      return { zone, offset, name, search: `${zone} ${offset} ${name}`.replace(/[_/]/g, " ").toLocaleLowerCase(locale) };
    });
  }, [value, systemTimeZone, locale, nowMs]);
  const query = search.trim().replace(/[_/]/g, " ").toLocaleLowerCase(locale);
  const filtered = options.filter(option => option.search.includes(query));
  return <>
    <input type="search" className="cal-timezone-search" aria-label={t("Search time zones")} placeholder={t("Search time zones")} value={search} onChange={event => setSearch(event.target.value)} />
    <div className="cal-timezone-options" role="group" aria-label={t("Time zones")}>
      {filtered.map(option => <button key={option.zone} type="button" className="cal-timezone-option" aria-pressed={value === option.zone} onClick={() => onChange(option.zone)}>
        <span>{timeZoneLabel(option.zone)}<small>{option.offset} · {option.name}</small></span>{value === option.zone && <Check size={14} />}
      </button>)}
      {filtered.length === 0 && <p>{t("No time zones found")}</p>}
    </div>
  </>;
}
