import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mediaPosition,
  mediaTime,
  type MediaSnapshot,
} from "../src/island/mediaModel";

test("media progress preserves zero, clamps at duration and stops when paused", () => {
  const snapshot = {
    capturedAtMs: 1000,
    track: { positionMs: 0, durationMs: 10_000, playing: true, rate: 2 },
  } as MediaSnapshot;
  assert.equal(mediaPosition(snapshot, 1000), 0);
  assert.equal(mediaPosition(snapshot, 3000), 4000);
  assert.equal(mediaPosition(snapshot, 30_000), 10_000);
  snapshot.track!.playing = false;
  assert.equal(mediaPosition(snapshot, 3000), 0);
  snapshot.track!.positionMs = null;
  assert.equal(mediaPosition(snapshot, 3000), null);
  assert.equal(mediaTime(null), "—:—");
  assert.equal(mediaTime(65_000), "1:05");
});
