import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseLrc,
  lyricIndex,
  currentLyric,
  hasEffectiveLyrics,
  decodeLyrics,
  readLyricsResponse,
} from "../src/island/lyrics";
test("LRC sorts repeated timestamps, combines translations and applies file offset", () => {
  const lines = parseLrc(
    "[offset:-500]\n[00:02.50][00:04.500]Hello\n[00:02.50]你好\n[00:01.005]Intro\n[ar:Artist]",
  );
  assert.deepEqual(lines, [
    { at: 505, text: "Intro" },
    { at: 2000, text: "Hello / 你好" },
    { at: 4000, text: "Hello" },
  ]);
  assert.equal(lyricIndex(lines, null), -1);
  assert.equal(lyricIndex(lines, 0), -1);
  assert.equal(lyricIndex(lines, 2000), 1);
  assert.equal(lyricIndex(lines, 1500, 500), 1);
  assert.equal(lyricIndex(lines, 9000), 2);
});
test("LRC keeps instrumental gaps, rejects oversized input and ignores metadata", () => {
  assert.deepEqual(parseLrc("[ti:Song]\n[00:00.00]\n[00:59.9]End"), [
    { at: 0, text: "" },
    { at: 59900, text: "End" },
  ]);
  assert.deepEqual(parseLrc("plain lyrics"), []);
  assert.throws(() => parseLrc("x".repeat(512001)));
});

test("LRC decoding supports UTF-8, UTF-16 and legacy Chinese text", () => {
  const utf8 = new TextEncoder().encode("[00:01]你好");
  assert.equal(decodeLyrics(utf8.buffer), "[00:01]你好");
  assert.equal(
    decodeLyrics(new Uint8Array([0xff, 0xfe, 0x60, 0x4f, 0x7d, 0x59]).buffer),
    "你好",
  );
  assert.equal(
    decodeLyrics(new Uint8Array([0xfe, 0xff, 0x4f, 0x60, 0x59, 0x7d]).buffer),
    "你好",
  );
  assert.equal(
    decodeLyrics(new Uint8Array([0xc4, 0xe3, 0xba, 0xc3]).buffer),
    "你好",
  );
  assert.throws(() => decodeLyrics(new ArrayBuffer(512001)));
  assert.throws(() => decodeLyrics(new Uint8Array([0xff]).buffer));
});
test("lyric sync rejects nonfinite positions and offsets", () => {
  const lines = parseLrc("[00:01]One");
  assert.equal(lyricIndex(lines, NaN), -1);
  assert.equal(lyricIndex(lines, Infinity), -1);
  assert.equal(lyricIndex(lines, 1000, Infinity), -1);
  assert.equal(
    parseLrc("[offset:" + "9".repeat(400) + "]\n[00:01]One")[0].at,
    1000,
  );
});
test("network lyrics are bounded during streaming and preserve split UTF-8", async () => {
  const bytes = new TextEncoder().encode("你好");
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, 2));
      controller.enqueue(bytes.slice(2));
      controller.close();
    },
  });
  assert.equal(await readLyricsResponse(new Response(stream)), "你好");
  let cancelled = false;
  const huge = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new Uint8Array(100));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(
    () => readLyricsResponse(new Response(huge), 10),
    /响应过大/,
  );
  assert.equal(cancelled, true);
  await assert.rejects(
    () => readLyricsResponse(new Response(null)),
    /响应为空/,
  );
});

test("currentLyric returns matched index and line while respecting offset", () => {
  const lines = parseLrc("[00:05.00]First\n[00:10.00]Second");
  assert.equal(currentLyric(lines, 4000), null);
  assert.deepEqual(currentLyric(lines, 5000), {
    index: 0,
    line: { at: 5000, text: "First" },
  });
  assert.deepEqual(currentLyric(lines, 9500, 500), {
    index: 1,
    line: { at: 10000, text: "Second" },
  });
});

test("single-line lyrics are treated as having no lyrics", () => {
  assert.equal(hasEffectiveLyrics(parseLrc("[00:00.00]纯音乐，请欣赏")), false);
  assert.equal(
    hasEffectiveLyrics(parseLrc("[00:00.00]纯音乐，请欣赏\n[00:10.00]")),
    false,
  );
  assert.equal(hasEffectiveLyrics([], "只有一行纯文本"), false);
  assert.equal(
    hasEffectiveLyrics(parseLrc("[00:01.00]第一句\n[00:05.00]第二句")),
    true,
  );
  assert.equal(hasEffectiveLyrics([], "第一行\n第二行"), true);
});
