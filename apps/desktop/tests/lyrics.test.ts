import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLrc, lyricIndex } from "../src/island/lyrics";
test("LRC sorts repeated timestamps, combines translations and applies file offset", () => {
 const lines = parseLrc("[offset:-500]\n[00:02.50][00:04.500]Hello\n[00:02.50]你好\n[00:01.005]Intro\n[ar:Artist]");
 assert.deepEqual(lines, [{ at: 505, text: "Intro" }, { at: 2000, text: "Hello / 你好" }, { at: 4000, text: "Hello" }]);
 assert.equal(lyricIndex(lines, null), -1);
 assert.equal(lyricIndex(lines, 0), -1);
 assert.equal(lyricIndex(lines, 2000), 1);
 assert.equal(lyricIndex(lines, 1500, 500), 1);
 assert.equal(lyricIndex(lines, 9000), 2);
});
test("LRC keeps instrumental gaps, rejects oversized input and ignores metadata", () => {
 assert.deepEqual(parseLrc("[ti:Song]\n[00:00.00]\n[00:59.9]End"), [{ at: 0, text: "" }, { at: 59900, text: "End" }]);
 assert.deepEqual(parseLrc("plain lyrics"), []);
 assert.throws(() => parseLrc("x".repeat(512001)));
});
