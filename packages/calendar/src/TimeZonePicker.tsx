import { useState } from "react";
import { useI18n } from "@tracel/timeline";
import { Popover, PopoverContent, PopoverTrigger } from "@tracel/timeline/desktop/components/ui/Popover";
import { getTimeZoneShortOffset } from "./time";
import { timeZoneLabel } from "./timeZoneCatalog";
import { TimeZonePickerPanel } from "./TimeZonePickerPanel";

export function TimeZonePicker({ value, systemTimeZone, nowMs, onChange }: {
  value: string | null; systemTimeZone: string; nowMs: number; onChange: (value: string | null) => void;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const timeZone = value ?? systemTimeZone;
  const offset = getTimeZoneShortOffset(timeZone, new Date(nowMs));
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" className="cal-timezone-trigger" aria-label={t("Display time zone")} title={`${t("Display time zone")}: ${timeZoneLabel(timeZone, locale)} (${offset})`}>
        {offset.includes(":") ? offset.replace("GMT", "") : offset}
      </button>
    </PopoverTrigger>
    <PopoverContent className="tzp-popover" aria-label={t("Display time zone")}>
      <TimeZonePickerPanel
        open={open}
        nowMs={nowMs}
        selectedTimeZone={value}
        systemTimeZone={systemTimeZone}
        showFollowComputer
        showLiveTime
        onSelect={(next) => {
          onChange(next);
          setOpen(false);
        }}
      />
    </PopoverContent>
  </Popover>;
}
