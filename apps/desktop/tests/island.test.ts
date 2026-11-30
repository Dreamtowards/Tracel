import { test } from "node:test";
import assert from "node:assert/strict";
import {
  byteRate,
  currentSample,
  focusRemaining,
  parsePreferences,
  percent,
  quotaCards,
  timerLabel,
  type IslandSnapshot,
  defaultPreferences,
  islandSize,
} from "../src/island/model";
import type { QuotaStatus } from "@tracel/quota/local";

test("island never presents disabled, expired or future system observations as live", () => {
  const snapshot = {
    collection: {
      settings: { enabled: true },
      latest: { capturedAtMs: 20_000, cpuPercent: 0 },
    },
  } as IslandSnapshot;
  assert.equal(currentSample(snapshot, 22_000)?.cpuPercent, 0);
  assert.equal(currentSample(snapshot, 28_001), null);
  assert.equal(currentSample(snapshot, 19_999), null);
  snapshot.collection.settings.enabled = false;
  assert.equal(currentSample(snapshot, 22_000), null);
  assert.equal(currentSample(null, 22_000), null);
});

test("zero readings stay visible and missing or invalid values stay unknown", () => {
  assert.equal(percent(0), "0%");
  assert.equal(byteRate(0), "0 B/s");
  for (const value of [null, undefined, NaN, Infinity, -1]) {
    assert.equal(percent(value), "—");
    assert.equal(byteRate(value), "—");
  }
  assert.equal(percent(101), "—");
  assert.equal(byteRate(1024), "1.0 KB/s");
});

test("focus uses a deadline and survives throttled frames or sleep without adding time", () => {
  assert.equal(focusRemaining(1_500_000, 0), 1500);
  assert.equal(focusRemaining(1_500_000, 1_499_001), 1);
  assert.equal(focusRemaining(1_500_000, 1_800_000), 0);
  assert.equal(focusRemaining(null, 0), 0);
  assert.equal(timerLabel(1500), "25:00");
  assert.equal(timerLabel(0), "00:00");
});

test("quota excludes disabled providers and labels retained readings after a failure", () => {
  const reading = {
    accountId: "local",
    accountName: "Local",
    plan: "",
    resetCredits: null,
    windows: [
      { id: "five-hours", name: "5 小时", remaining: 0, resetsAt: null },
    ],
  };
  const status = {
    enabled: ["codex"],
    latest: [
      { provider: "codex", at: 20_000, reading: null, error: "offline" },
      { provider: "cursor", at: 20_000, reading, error: null },
    ],
    previousReadings: { codex: { at: 10_000, reading } },
  } as unknown as QuotaStatus;
  assert.deepEqual(quotaCards(status, 22_000), [
    {
      key: "codex:five-hours",
      provider: "codex",
      name: "5 小时",
      remaining: 0,
      stale: true,
    },
  ]);
  status.latest[0].reading = reading;
  status.latest[0].error = null;
  assert.equal(quotaCards(status, 22_000)[0].stale, false);
  assert.equal(quotaCards(status, 700_000)[0].stale, true);
});

test("malformed appearance settings fall back to supported themes and docks", () => {
  assert.deepEqual(parsePreferences("{"), defaultPreferences);
  assert.deepEqual(parsePreferences('{"dock":"left","theme":"custom"}'), {
    dock: "top",
    theme: "midnight",
    width: 460,
    height: 320,
    padding: 20,
  });
  assert.deepEqual(parsePreferences('{"dock":"bottom","theme":"cream"}'), {
    dock: "bottom",
    theme: "cream",
    width: 460,
    height: 320,
    padding: 20,
  });
});

test("island sizing bounds old preferences, invalid values and oversized gestures", () => {
  assert.deepEqual(islandSize(NaN, Infinity), { width: 460, height: 320 });
  assert.deepEqual(islandSize(-1, 9000), { width: 340, height: 600 });
  assert.deepEqual(parsePreferences('{"width":530,"height":400}'), {
    ...defaultPreferences,
    width: 530,
    height: 400,
  });
});
