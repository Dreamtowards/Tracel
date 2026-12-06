import { getLocalTimeZone } from "@tracel/calendar/time";
import { TimeZonePickerPanel } from "@tracel/calendar/timezone-picker";
import { useI18n } from "@tracel/timeline";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@tracel/timeline/desktop/components/ui/Popover";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "../components/ui/Button";
import type { HourFormat } from "./model";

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
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const systemTimeZone = useMemo(() => getLocalTimeZone(), []);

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
        className="tzp-popover"
        align="start"
        aria-label={t("Add time zone")}
      >
        <TimeZonePickerPanel
          open={open}
          nowMs={nowMs}
          systemTimeZone={systemTimeZone}
          disabledTimeZones={existingZones}
          showFollowComputer={false}
          showLiveTime
          hourFormat={hourFormat}
          initialMode="city"
          onSelect={(timeZone) => {
            if (!timeZone || existingZones.has(timeZone)) return;
            onAdd(timeZone);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
