import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { privateCalendarText, type PrivacyPreferences } from "./privacy";

const PrivacyContext = createContext({
  enabled: false,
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
      enabled: preferences.mode !== "off",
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

/** The editable control keeps its real value; its inert twin paints only private text. */
function PrivateField({
  multiline,
  value,
  className = "",
  ...props
}: {
  multiline: boolean;
  value: string;
} & (ComponentProps<"input"> | ComponentProps<"textarea">)) {
  const privacy = useCalendarPrivacy();
  const control = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const display = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const privateValue = privacy.text(value);
  const syncScroll = () => {
    if (control.current && display.current) {
      display.current.scrollLeft = control.current.scrollLeft;
      display.current.scrollTop = control.current.scrollTop;
    }
  };
  useLayoutEffect(syncScroll, [value, privateValue, privacy.enabled]);
  const Tag = multiline ? "textarea" : "input";
  if (!privacy.enabled) {
    return multiline ? (
      <textarea
        {...(props as ComponentProps<"textarea">)}
        className={className}
        value={value}
      />
    ) : (
      <input
        {...(props as ComponentProps<"input">)}
        className={className}
        value={value}
      />
    );
  }
  return (
    <span className={`cal-private-field ${className}`}>
      {multiline ? (
        <textarea
          {...(props as ComponentProps<"textarea">)}
          ref={control as React.Ref<HTMLTextAreaElement>}
          className={`${className} cal-private-raw`}
          value={value}
          onScroll={syncScroll}
          autoComplete="off"
          spellCheck={false}
        />
      ) : (
        <input
          {...(props as ComponentProps<"input">)}
          ref={control as React.Ref<HTMLInputElement>}
          className={`${className} cal-private-raw`}
          value={value}
          onScroll={syncScroll}
          autoComplete="off"
          spellCheck={false}
        />
      )}
      <Tag
        ref={display as React.Ref<HTMLInputElement & HTMLTextAreaElement>}
        className={`${className} cal-private-display`}
        value={privateValue}
        placeholder={props.placeholder}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
        autoComplete="off"
      />
    </span>
  );
}

export function PrivateInput(
  props: ComponentProps<"input"> & { value: string },
) {
  return <PrivateField {...props} multiline={false} />;
}
export function PrivateTextarea(
  props: ComponentProps<"textarea"> & { value: string },
) {
  return <PrivateField {...props} multiline />;
}
