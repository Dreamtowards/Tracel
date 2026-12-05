import { createContext, useContext, useMemo, type ReactNode } from "react";
import { privateCalendarText, type PrivacyPreferences } from "./privacy";

const PrivacyContext = createContext({
  text: (value: string) => value,
});

export function CalendarPrivacy({
  preferences,
  children,
}: {
  preferences: PrivacyPreferences;
  children: ReactNode;
}) {
  const value = useMemo(() => {
    const cache = new Map<string, string>();
    return {
      text: (text: string) => {
        if (preferences.mode === "off") return text;
        const cached = cache.get(text);
        if (cached !== undefined) return cached;
        const result = privateCalendarText(text, preferences);
        if (cache.size >= 512) cache.clear();
        cache.set(text, result);
        return result;
      },
    };
  }, [preferences]);
  return (
    <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>
  );
}

export const useCalendarPrivacy = () => useContext(PrivacyContext);
