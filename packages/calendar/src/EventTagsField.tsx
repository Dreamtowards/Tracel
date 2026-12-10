import { useI18n } from "@tracel/timeline";
import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { parseAnnotationToken, type EventPropEntry } from "./eventAnnotations";

export function EventTagsField({
  tags,
  props: eventProps,
  availableTags = [],
  readOnly = false,
  compact = false,
  onChange,
}: {
  tags: readonly string[];
  props: readonly EventPropEntry[];
  availableTags?: readonly string[];
  readOnly?: boolean;
  compact?: boolean;
  onChange: (nextTags: string[], nextProps: EventPropEntry[]) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);

  const commitDraft = (rawInput: string) => {
    let cleaned = rawInput.trim();
    if (!cleaned) {
      setDraft("");
      return;
    }
    if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    const parsed = parseAnnotationToken(cleaned);
    if (!parsed) {
      setDraft("");
      return;
    }
    if (parsed.kind === "prop") {
      const nextProps = [...eventProps];
      const existingIdx = nextProps.findIndex(
        (p) => p.key.toLocaleLowerCase() === parsed.entry.key.toLocaleLowerCase(),
      );
      if (existingIdx >= 0) {
        nextProps[existingIdx] = parsed.entry;
      } else {
        nextProps.push(parsed.entry);
      }
      onChange([...tags], nextProps);
    } else {
      const nextTags = [...tags];
      const seen = new Set(nextTags.map((item) => item.toLocaleLowerCase()));
      for (const item of parsed.tags) {
        const norm = item.toLocaleLowerCase();
        if (!seen.has(norm)) {
          seen.add(norm);
          nextTags.push(item);
        }
      }
      onChange(nextTags, [...eventProps]);
    }
    setDraft("");
  };

  const removeTag = (index: number) => {
    onChange(
      tags.filter((_, i) => i !== index),
      [...eventProps],
    );
  };

  const removeProp = (index: number) => {
    onChange(
      [...tags],
      eventProps.filter((_, i) => i !== index),
    );
  };

  const suggestions = useMemo(() => {
    if (readOnly || availableTags.length === 0) return [];
    const active = new Set(tags.map((item) => item.toLocaleLowerCase()));
    const q = draft.trim().toLocaleLowerCase();
    return availableTags
      .filter((item) => {
        const norm = item.toLocaleLowerCase();
        if (active.has(norm)) return false;
        return !q || norm.includes(q);
      })
      .slice(0, 6);
  }, [readOnly, availableTags, tags, draft]);

  if (readOnly && tags.length === 0 && eventProps.length === 0) {
    return null;
  }

  return (
    <div className={`cal-tags-field${compact ? " is-compact" : ""}`}>
      {(tags.length > 0 || eventProps.length > 0) && (
        <div className="cal-tags-chips">
          {tags.map((tag, idx) => (
            <span key={`tag-${tag}`} className="cal-tag-chip">
              <span>{tag}</span>
              {!readOnly && (
                <button
                  type="button"
                  className="cal-tag-chip-remove"
                  aria-label={t("Delete")}
                  onClick={() => removeTag(idx)}
                >
                  <X size={10} />
                </button>
              )}
            </span>
          ))}
          {eventProps.map((entry, idx) => (
            <span key={`prop-${entry.key}-${idx}`} className="cal-tag-chip is-prop">
              <span className="cal-prop-key">{`${entry.key}:`}</span>
              <span>{entry.value}</span>
              {!readOnly && (
                <button
                  type="button"
                  className="cal-tag-chip-remove"
                  aria-label={t("Delete")}
                  onClick={() => removeProp(idx)}
                >
                  <X size={10} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {!readOnly && (
        <>
          <input
            type="text"
            className="cal-tags-input"
            placeholder={t("Add tag or key: value")}
            value={draft}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              if (draft.trim()) commitDraft(draft);
              setFocused(false);
            }}
            onChange={(e) => {
              const val = e.target.value;
              if ((val.endsWith(",") || val.endsWith("，")) && !val.includes(":")) {
                commitDraft(val.slice(0, -1));
                return;
              }
              setDraft(val);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                commitDraft(draft);
              } else if (e.key === "Backspace" && !draft) {
                if (eventProps.length > 0) {
                  removeProp(eventProps.length - 1);
                } else if (tags.length > 0) {
                  removeTag(tags.length - 1);
                }
              }
            }}
          />
          {focused && suggestions.length > 0 && (
            <div className="cal-tags-suggestions">
              {suggestions.map((item) => (
                <button
                  key={item}
                  type="button"
                  className="cal-tag-suggestion"
                  onMouseDown={(e) => {
                    // Commit before input blur fires so suggestion clicks never race with blur.
                    e.preventDefault();
                    commitDraft(item);
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
