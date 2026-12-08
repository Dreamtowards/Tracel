"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { dateLabel as formatDate, duration as formatDuration, clock, type Capture } from "./model";
import { timelineZh } from "./messages.zh";

export type Locale = "en" | "zh-CN";
export type Messages = Readonly<Record<string, string>>;
export function translate(locale: Locale, messages: Messages, text: string, values: Record<string, string | number> = {}) {
  const message = locale === "zh-CN" ? messages[text] ?? timelineZh[text] ?? text : text;
  return message.replace(/\{(\w+)\}/g, (placeholder, key: string) => String(values[key] ?? placeholder));
}
function createLocale(locale: Locale, messages: Messages) {
  return {
    locale,
    t: (text: string, values?: Record<string, string | number>) => translate(locale, messages, text, values),
    duration: (seconds: number, compact = false) => locale === "en" ? formatDuration(seconds, compact) : formatDuration(seconds, compact).replace(/d/g, "天").replace(/h/g, "小时").replace(/m/g, "分").replace(/s/g, "秒"),
    dateLabel: (seconds: number) => locale === "en" ? formatDate(seconds) : `10月${8 + Math.floor(seconds / 86400)}日`,
  };
}
const noMessages: Messages = {};
const Context = createContext(createLocale("en", noMessages));
export function I18nProvider({ locale, messages = noMessages, children }: { locale: Locale; messages?: Messages; children: ReactNode }) {
  const value = useMemo(() => createLocale(locale, messages), [locale, messages]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const useI18n = () => useContext(Context);

/** Real captures use local wall-clock labels; demo formatting stays unchanged. */
export function useCaptureTime(data: Capture | null | undefined, timeZone?: string) {
  const { locale, dateLabel } = useI18n();
  const epoch = data?.epoch, kind = data?.kind;
  return useMemo(() => {
    if (kind !== "recorded" || !epoch) return { dateLabel, clock };
    const origin = Date.parse(epoch);
    const date = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone });
    const time = { hourCycle: "h23", hour: "2-digit", minute: "2-digit", timeZone } as const;
    const minutes = new Intl.DateTimeFormat(locale, time);
    const seconds = new Intl.DateTimeFormat(locale, { ...time, second: "2-digit" });
    return {
      dateLabel: (value: number) => date.format(new Date(origin + value * 1000)),
      clock: (value: number, detailed = false) => (detailed ? seconds : minutes).format(new Date(origin + value * 1000)),
    };
  }, [epoch, kind, locale, dateLabel, timeZone]);
}
