import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PRIVACY, privateCalendarText } from "../src/privacy";

test("recording privacy preserves whitespace and complete graphemes, with an explicit leading count", () => {
  const source = "和小王讨论 Tracel 版本 2026\n👨‍👩‍👧‍👦 café";
  assert.equal(privateCalendarText(source, DEFAULT_PRIVACY), source);
  assert.equal(
    privateCalendarText("和小王讨论 Tracel", {
      mode: "mask",
      preserveLeading: 1,
    }),
    "和**** ******",
  );
  assert.equal(
    privateCalendarText("和小王讨论", { mode: "mask", preserveLeading: 2 }),
    "和小***",
  );
  assert.equal(
    privateCalendarText("👨‍👩‍👧‍👦 e\u0301\n午休", {
      mode: "mask",
      preserveLeading: 0,
    }),
    "* *\n**",
  );
  assert.equal(
    privateCalendarText("👨‍👩‍👧‍👦 e\u0301", { mode: "mask", preserveLeading: 1 }),
    "👨‍👩‍👧‍👦 *",
  );
  assert.equal(
    privateCalendarText("", { mode: "random", preserveLeading: 2 }),
    "",
  );
});

test("shuffle keeps the original characters and word separators and changes distinct short words", () => {
  const source = "和小王讨论 Tracel 版本 2026\n午休";
  const result = privateCalendarText(source, {
    mode: "shuffle",
    preserveLeading: 2,
  });
  assert.notEqual(result, source);
  assert.equal(
    privateCalendarText("午休", { mode: "shuffle", preserveLeading: 0 }),
    "休午",
  );
  const words = source.split(/\s+/);
  result.split(/\s+/).forEach((word, index) => {
    assert.deepEqual(Array.from(word).sort(), Array.from(words[index]!).sort());
  });
  assert.equal(result.match(/\s/g)?.join(""), source.match(/\s/g)?.join(""));
});

test("similar random text retains scripts, case and digits rather than substituting only ASCII", () => {
  const source = "午间休息 ABcd 0123\nかな カナ 한글";
  const preferences = { mode: "random", preserveLeading: 0 } as const;
  const result = privateCalendarText(source, preferences);
  assert.match(
    result,
    /^\p{Script=Han}{4} [A-Z]{2}[a-z]{2} [0-9]{4}\n\p{Script=Hiragana}{2} \p{Script=Katakana}{2} \p{Script=Hangul}{2}$/u,
  );
  Array.from(source).forEach((character, index) => {
    if (!/\s/u.test(character))
      assert.notEqual(Array.from(result)[index], character);
  });
  for (let index = 0; index < 20; index++)
    assert.equal(privateCalendarText(source, preferences), result);
  assert.match(
    privateCalendarText("和小王讨论", { mode: "random", preserveLeading: 2 }),
    /^和小\p{Script=Han}{3}$/u,
  );
});
