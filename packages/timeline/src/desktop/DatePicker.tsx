import { enUS, zhCN } from "react-day-picker/locale";
import { useI18n, type Locale } from "@tracel/timeline";
import { Button } from "./components/ui/Button";
import { useState } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";
import { Calendar } from "./components/ui/Calendar";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/Popover";
import { utcMsToDateKey } from "../timeZone";

function parseDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export default function DatePicker({ value, min, max, onChange, timeZone }: {
  value: string; min: string; max: string; onChange: (value: string) => void; timeZone?: string;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const selected = parseDate(value), first = parseDate(min), last = parseDate(max);
  const today = parseDate(utcMsToDateKey(Date.now(), timeZone));
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><Button className="ui-date-trigger" aria-label={t("Capture date")} title={t("Choose capture date")}><CalendarDays size={14} /><span>{selected.toLocaleDateString(locale === "en" ? "en-US" : locale, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}</span><ChevronDown size={13} /></Button></PopoverTrigger>
    <PopoverContent aria-label={t("Choose capture date")} className="ui-date-popover">
      <Calendar locale={locale === "zh-CN" ? zhCN : enUS} timeZone="UTC" today={today} mode="single" required selected={selected} defaultMonth={selected} startMonth={first} endMonth={last} disabled={[{ before: first }, { after: last }]} autoFocus
        onSelect={(day) => {
          onChange(utcMsToDateKey(day.getTime(), "UTC"));
          setOpen(false);
        }} />
    </PopoverContent>
  </Popover>;
}
