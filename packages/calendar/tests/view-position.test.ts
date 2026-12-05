import assert from "node:assert/strict";
import test from "node:test";
import {
  readCalendarPosition,
  saveCalendarPosition,
} from "../src/viewPosition";
import { getVisibleDateKeys } from "../src/time";

function memoryStorage() {
  let value: string | null = null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
}

test("calendar navigation restores a panned week and fractional scroll position without keeping event data", () => {
  const storage = memoryStorage();
  assert.equal(readCalendarPosition(storage), null);
  const position = {
    anchorDateKey: "2026-12-02",
    alignWeek: false,
    scrollMinute: 615.5,
  };
  saveCalendarPosition(position, storage);
  const restored = readCalendarPosition(storage)!;
  assert.deepEqual(restored, position);
  assert.equal(
    getVisibleDateKeys(restored.anchorDateKey, 7, 1, restored.alignWeek)[0],
    "2026-12-02",
  );
  assert.ok(storage.getItem()!.length < 128);
});

test("midnight and a not-yet-scrolled view retain distinct saved positions", () => {
  const storage = memoryStorage();
  for (const scrollMinute of [0, null]) {
    saveCalendarPosition(
      { anchorDateKey: "2026-12-05", alignWeek: true, scrollMinute },
      storage,
    );
    assert.equal(readCalendarPosition(storage)!.scrollMinute, scrollMinute);
  }
});

test("unavailable or invalid session storage falls back to the normal initial view", () => {
  const storage = memoryStorage();
  for (const raw of [
    "{",
    "null",
    "{}",
    JSON.stringify({
      anchorDateKey: "2026-02-30",
      alignWeek: false,
      scrollMinute: 10,
    }),
    JSON.stringify({
      anchorDateKey: "2026-12-05",
      alignWeek: true,
      scrollMinute: -1,
    }),
    JSON.stringify({
      anchorDateKey: "2026-12-05",
      alignWeek: "false",
      scrollMinute: 20,
    }),
  ]) {
    storage.setItem("", raw);
    assert.equal(readCalendarPosition(storage), null);
  }
  const unavailable = {
    getItem: () => {
      throw new Error("unavailable");
    },
    setItem: () => {
      throw new Error("unavailable");
    },
  };
  assert.equal(readCalendarPosition(unavailable), null);
  assert.doesNotThrow(() =>
    saveCalendarPosition(
      { anchorDateKey: "2026-12-05", alignWeek: true, scrollMinute: 0 },
      unavailable,
    ),
  );
});
