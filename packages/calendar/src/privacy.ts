export const PRIVACY_MODES = ["off", "shuffle", "random", "mask"] as const;
export type PrivacyMode = (typeof PRIVACY_MODES)[number];
export interface PrivacyPreferences {
  mode: PrivacyMode;
  preserveLeading: 0 | 1 | 2;
}
export const DEFAULT_PRIVACY: PrivacyPreferences = {
  mode: "off",
  preserveLeading: 1,
};

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const han = Array.from(
  "山水林风云雨星月光海青白红绿春夏秋冬花草树木东西南北天地日夜书画文字清明平安远近大小长短高低新旧飞走行坐石竹湖河岛桥舟路灯门窗庭园城乡晨暮音乐心梦雪霜雾霞松柏梅兰荷叶川原田野",
);
const emoji = ["🌲", "🌻", "🌙", "⭐", "🍀", "🍎", "🚲", "⛵", "🎨", "🎵"];
const digitPools = [
  "0123456789",
  "０１２３４５６７８９",
  "٠١٢٣٤٥٦٧٨٩",
  "۰۱۲۳۴۵۶۷۸۹",
  "०१२३४५६७८९",
];

function randomFor(text: string) {
  let state = 2166136261;
  for (const character of text)
    state = Math.imul(state ^ character.codePointAt(0)!, 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function substitute(character: string, random: () => number): string {
  const choose = (pool: readonly string[]) => {
    const alternatives = pool.filter((value) => value !== character);
    return alternatives[Math.floor(random() * alternatives.length)]!;
  };
  if (/\p{Script=Han}/u.test(character)) return choose(han);
  if (/^[A-Z]$/.test(character))
    return choose(Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ"));
  if (/^[a-z]$/.test(character))
    return choose(Array.from("abcdefghijklmnopqrstuvwxyz"));
  if (/\p{Script=Latin}/u.test(character)) {
    return choose(
      Array.from(
        character === character.toUpperCase()
          ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
          : "abcdefghijklmnopqrstuvwxyz",
      ),
    );
  }
  if (/\p{Script=Greek}/u.test(character))
    return choose(
      Array.from(
        character === character.toUpperCase()
          ? "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ"
          : "αβγδεζηθικλμνξοπρστυφχψω",
      ),
    );
  if (/\p{Script=Cyrillic}/u.test(character))
    return choose(
      Array.from(
        character === character.toUpperCase()
          ? "АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЭЮЯ"
          : "абвгдежзийклмнопрстуфхцчшщэюя",
      ),
    );
  if (/\p{Script=Arabic}/u.test(character) && /\p{L}/u.test(character))
    return choose(Array.from("ابتثجحخدذرزسشصضطظعغفقكلمنهوي"));
  for (const digits of digitPools)
    if (digits.includes(character)) return choose(Array.from(digits));
  if (/\p{Extended_Pictographic}/u.test(character)) return choose(emoji);
  for (const [script, start, length] of [
    [/\p{Script=Hiragana}/u, 0x3041, 86],
    [/\p{Script=Katakana}/u, 0x30a1, 90],
    [/\p{Script=Hangul}/u, 0xac00, 11172],
    [/\p{Script=Hebrew}/u, 0x05d0, 27],
  ] as const) {
    if (script.test(character)) {
      const offset =
        (character.codePointAt(0)! -
          start +
          1 +
          Math.floor(random() * (length - 1))) %
        length;
      return String.fromCodePoint(start + offset);
    }
  }
  if (/\p{L}|\p{N}|\p{M}/u.test(character)) return "*";
  return character;
}

/** Display projection only. Callers retain their original values for every write. */
export function privateCalendarText(
  text: string,
  preferences: PrivacyPreferences,
): string {
  if (preferences.mode === "off" || !text) return text;
  const characters = Array.from(
    segmenter.segment(text),
    ({ segment }) => segment,
  );
  const random = randomFor(text);
  if (preferences.mode === "shuffle") {
    const result = [...characters];
    for (let start = 0; start < result.length; ) {
      if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(result[start]!)) {
        start++;
        continue;
      }
      let end = start + 1;
      while (
        end < result.length &&
        /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(result[end]!)
      )
        end++;
      for (let index = end - 1; index > start; index--) {
        const other = start + Math.floor(random() * (index - start + 1));
        [result[index], result[other]] = [result[other]!, result[index]!];
      }
      if (
        result
          .slice(start, end)
          .every((value, index) => value === characters[start + index])
      ) {
        for (let other = start + 1; other < end; other++) {
          if (result[other] !== result[start]) {
            [result[start], result[other]] = [result[other]!, result[start]!];
            break;
          }
        }
      }
      start = end;
    }
    return result.join("");
  }
  let leading = preferences.preserveLeading;
  return characters
    .map((character) => {
      if (/^\s+$/u.test(character)) return character;
      if (leading > 0) {
        leading--;
        return character;
      }
      return preferences.mode === "mask" ? "*" : substitute(character, random);
    })
    .join("");
}
