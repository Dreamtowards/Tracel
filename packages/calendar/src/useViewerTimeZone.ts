import { useEffect, useState } from "react";
import { getLocalTimeZone } from "./time";
import { readTimeZonePreference, saveTimeZonePreference, TIME_ZONE_PREF_KEY } from "./timeZonePreference";

export function useViewerTimeZone() {
  const [preference, setPreference] = useState(readTimeZonePreference);
  const [systemTimeZone, setSystemTimeZone] = useState(getLocalTimeZone);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.storageArea === localStorage && event.key === TIME_ZONE_PREF_KEY) setPreference(readTimeZonePreference());
    };
    const focus = () => setSystemTimeZone(getLocalTimeZone());
    window.addEventListener("storage", sync);
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", focus);
    };
  }, []);
  return {
    preference, systemTimeZone, viewerTz: preference ?? systemTimeZone,
    change: (next: string | null) => {
      setPreference(next);
      saveTimeZonePreference(next);
    },
  };
}
