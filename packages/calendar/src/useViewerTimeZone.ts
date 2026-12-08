import { useEffect, useState } from "react";
import { getLocalTimeZone } from "@tracel/timeline/time-zone";
import { readTimeZonePreference, saveTimeZonePreference, TIME_ZONE_PREF_KEY } from "./timeZonePreference";

const changeEvent = "tracel:calendar-time-zone";

export function useViewerTimeZone() {
  const [preference, setPreference] = useState(readTimeZonePreference);
  const [systemTimeZone, setSystemTimeZone] = useState(getLocalTimeZone);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === TIME_ZONE_PREF_KEY || event.key === null)) setPreference(readTimeZonePreference());
    };
    const syncLocal = (event: Event) => setPreference((event as CustomEvent<string | null>).detail);
    const focus = () => setSystemTimeZone(getLocalTimeZone());
    window.addEventListener("storage", sync);
    window.addEventListener(changeEvent, syncLocal);
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(changeEvent, syncLocal);
      window.removeEventListener("focus", focus);
    };
  }, []);
  return {
    preference, systemTimeZone, viewerTz: preference ?? systemTimeZone,
    change: (next: string | null) => {
      setPreference(next);
      saveTimeZonePreference(next);
      window.dispatchEvent(new CustomEvent(changeEvent, { detail: next }));
    },
  };
}
