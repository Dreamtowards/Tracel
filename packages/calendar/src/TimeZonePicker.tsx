import { useMemo, useState } from "react";
import { useI18n } from "@tracel/timeline";
import { Popover, PopoverContent, PopoverTrigger } from "@tracel/timeline/desktop/components/ui/Popover";
import { Check } from "lucide-react";
import { getTimeZoneShortOffset } from "./time";

export function TimeZonePicker({ value, systemTimeZone, nowMs, onChange }: {
  value: string | null; systemTimeZone: string; nowMs: number; onChange: (value: string | null) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const timeZone = value ?? systemTimeZone;
  const offset = getTimeZoneShortOffset(timeZone, new Date(nowMs));
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" className="cal-timezone-trigger" aria-label={t("Display time zone")} title={`${t("Display time zone")}: ${timeZone} (${offset})`}>
        {offset.includes(":") ? offset.replace("GMT", "") : offset}
      </button>
    </PopoverTrigger>
    <PopoverContent className="cal-timezone-popover" aria-label={t("Display time zone")}>
      {open && <TimeZoneOptions value={value} systemTimeZone={systemTimeZone} nowMs={nowMs} onChange={next => { onChange(next); setOpen(false); }} />}
    </PopoverContent>
  </Popover>;
}

function TimeZoneOptions({ value, systemTimeZone, nowMs, onChange }: {
  value: string | null; systemTimeZone: string; nowMs: number; onChange: (value: string | null) => void;
}) {
  const { t, locale } = useI18n();
  const [search, setSearch] = useState("");
  const options = useMemo(() => {
    const zones = [...new Set([value ?? systemTimeZone, systemTimeZone, "UTC", ...Intl.supportedValuesOf("timeZone")])];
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
    <strong>{t("Display time zone")}</strong>
    <input type="search" className="cal-timezone-search" aria-label={t("Search time zones")} placeholder={t("Search time zones")} value={search} onChange={event => setSearch(event.target.value)} />
    <button type="button" className="cal-timezone-option" aria-pressed={value === null} onClick={() => onChange(null)}>
      <span>{t("Follow computer")}<small>{systemTimeZone.replaceAll("_", " ")}</small></span>{value === null && <Check size={14} />}
    </button>
    <div className="cal-timezone-options" role="group" aria-label={t("Time zones")}>
      {filtered.map(option => <button key={option.zone} type="button" className="cal-timezone-option" aria-pressed={value === option.zone} onClick={() => onChange(option.zone)}>
        <span>{option.zone.replaceAll("_", " ")}<small>{option.offset} · {option.name}</small></span>{value === option.zone && <Check size={14} />}
      </button>)}
      {filtered.length === 0 && <p>{t("No time zones found")}</p>}
    </div>
    <p className="cal-timezone-help">{t("Changes the calendar display. Existing events keep their own time zones.")}</p>
  </>;
}
