export interface EventPropEntry {
  key: string;
  value: string;
}

export interface ParsedEventTitle {
  displayTitle: string;
  struck: boolean;
}

export interface ParsedEventDescription {
  body: string;
  tags: string[];
  props: EventPropEntry[];
  rawAnnotationBlock: string | null;
}

export function parseEventTitle(rawTitle: string): ParsedEventTitle {
  const trimmed = rawTitle.trim();
  if (trimmed.length >= 4 && trimmed.startsWith("~~") && trimmed.endsWith("~~")) {
    const inner = trimmed.slice(2, -2).trim();
    if (inner.length > 0) {
      return { displayTitle: inner, struck: true };
    }
  }
  return { displayTitle: rawTitle, struck: false };
}

export function toggleEventTitleStrike(rawTitle: string, nextStruck?: boolean): string {
  const { displayTitle, struck } = parseEventTitle(rawTitle);
  const target = nextStruck ?? !struck;
  const clean = displayTitle.trim();
  if (!clean) return rawTitle;
  return target ? `~~${clean}~~` : clean;
}

const PROP_PATTERN = /^([^:\r\n[\]]+?):\s+(.+)$/;

export function parseAnnotationToken(
  token: string,
): { kind: "prop"; entry: EventPropEntry } | { kind: "tags"; tags: string[] } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const propMatch = PROP_PATTERN.exec(trimmed);
  if (propMatch) {
    const key = propMatch[1]!.trim();
    const value = propMatch[2]!.trim();
    if (
      key.length > 0 &&
      value.length > 0 &&
      !value.startsWith("//") &&
      !/^https?$/i.test(key)
    ) {
      return { kind: "prop", entry: { key, value } };
    }
  }
  const tags = trimmed
    .split(/[,，]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return tags.length > 0 ? { kind: "tags", tags } : null;
}

/**
 * Parses trailing bracket annotations (`[tagA, tagB][tagC][prop: value]`) from
 * an event description. Only triggers when the trimmed description ends with `]`.
 */
export function parseEventDescription(
  rawDescription: string | null | undefined,
): ParsedEventDescription {
  if (!rawDescription) {
    return { body: "", tags: [], props: [], rawAnnotationBlock: null };
  }
  const trimmedEnd = rawDescription.trimEnd();
  if (trimmedEnd.length === 0 || trimmedEnd[trimmedEnd.length - 1] !== "]") {
    return { body: rawDescription, tags: [], props: [], rawAnnotationBlock: null };
  }

  let cursor = trimmedEnd.length;
  const matchedGroups: string[] = [];
  let blockStart = cursor;

  while (cursor > 0 && trimmedEnd[cursor - 1] === "]") {
    let openIdx = -1;
    for (let i = cursor - 2; i >= 0; i -= 1) {
      const ch = trimmedEnd[i]!;
      if (ch === "\n" || ch === "\r" || ch === "]") {
        break;
      }
      if (ch === "[") {
        openIdx = i;
        break;
      }
    }
    if (openIdx === -1) break;
    const inner = trimmedEnd.slice(openIdx + 1, cursor - 1);
    if (!inner.trim()) break;

    matchedGroups.unshift(inner);
    blockStart = openIdx;

    let wsStart = openIdx;
    while (wsStart > 0 && (trimmedEnd[wsStart - 1] === " " || trimmedEnd[wsStart - 1] === "\t")) {
      wsStart -= 1;
    }
    if (wsStart > 0 && trimmedEnd[wsStart - 1] === "]") {
      cursor = wsStart;
      continue;
    }
    break;
  }

  if (matchedGroups.length === 0) {
    return { body: rawDescription, tags: [], props: [], rawAnnotationBlock: null };
  }

  // Ensure the trailing annotation block does not splice an inline word like `arr[0]`.
  if (blockStart > 0 && !/\s/.test(trimmedEnd[blockStart - 1]!)) {
    return { body: rawDescription, tags: [], props: [], rawAnnotationBlock: null };
  }

  const tags: string[] = [];
  const seenTags = new Set<string>();
  const props: EventPropEntry[] = [];

  for (const group of matchedGroups) {
    const parsed = parseAnnotationToken(group);
    if (!parsed) continue;
    if (parsed.kind === "prop") {
      props.push(parsed.entry);
    } else {
      for (const tag of parsed.tags) {
        const norm = tag.toLocaleLowerCase();
        if (!seenTags.has(norm)) {
          seenTags.add(norm);
          tags.push(tag);
        }
      }
    }
  }

  if (tags.length === 0 && props.length === 0) {
    return { body: rawDescription, tags: [], props: [], rawAnnotationBlock: null };
  }

  const body = trimmedEnd.slice(0, blockStart).replace(/\s+$/, "");
  const rawAnnotationBlock = trimmedEnd.slice(blockStart);
  return { body, tags, props, rawAnnotationBlock };
}

export function formatEventDescription(
  body: string,
  tags: readonly string[],
  props: readonly EventPropEntry[],
): string | null {
  const cleanBody = body.replace(/\s+$/, "");

  const cleanTags: string[] = [];
  const seenTags = new Set<string>();
  for (const raw of tags) {
    const t = raw.trim();
    if (!t) continue;
    const norm = t.toLocaleLowerCase();
    if (!seenTags.has(norm)) {
      seenTags.add(norm);
      cleanTags.push(t);
    }
  }

  const cleanProps: EventPropEntry[] = [];
  for (const p of props) {
    const k = p.key.trim();
    const v = p.value.trim();
    if (k && v) cleanProps.push({ key: k, value: v });
  }

  const segments: string[] = [];
  if (cleanTags.length > 0) {
    segments.push(`[${cleanTags.join(", ")}]`);
  }
  for (const p of cleanProps) {
    segments.push(`[${p.key}: ${p.value}]`);
  }

  if (segments.length === 0) {
    return cleanBody || null;
  }

  const suffix = segments.join("");
  return cleanBody ? `${cleanBody}\n\n${suffix}` : suffix;
}

export function eventHasTag(description: string | null | undefined, tag: string): boolean {
  const target = tag.trim().toLocaleLowerCase();
  if (!target) return true;
  const { tags } = parseEventDescription(description);
  return tags.some((item) => item.toLocaleLowerCase() === target);
}

export interface TagStat {
  tag: string;
  count: number;
}

export function collectEventTagStats(
  events: ReadonlyArray<{ description: string | null | undefined }>,
): TagStat[] {
  const map = new Map<string, { tag: string; count: number }>();
  for (const ev of events) {
    const { tags } = parseEventDescription(ev.description);
    for (const tag of tags) {
      const key = tag.toLocaleLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { tag, count: 1 });
      }
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag),
  );
}
