export const fixedTimeZones = Array.from({ length: 27 }, (_, index) => {
  const hours = index - 12;
  return {
    hours,
    // IANA's Etc/GMT identifiers use the opposite sign to UTC offsets.
    timeZone: hours === 0 ? "UTC" : `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`,
    label: hours === 0 ? "UTC+0" : `UTC${hours > 0 ? "+" : "−"}${Math.abs(hours)}`,
  };
});

export function fixedTimeZone(timeZone: string | null) {
  return fixedTimeZones.find(option => option.timeZone === timeZone);
}

export function timeZoneLabel(timeZone: string): string {
  return fixedTimeZone(timeZone)?.label ?? timeZone.replaceAll("_", " ");
}
