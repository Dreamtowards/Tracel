import { test } from "node:test";
import assert from "node:assert/strict";
import {
  automaticScene,
  scenePage,
  eventBaseline,
  detectEvents,
} from "../src/island/automatic";
import {
  parsePreferences,
  defaultPreferences,
  type IslandSnapshot,
} from "../src/island/model";
import type { MediaSnapshot } from "../src/island/mediaModel";
import { applyPreset, restoreLayout } from "../src/island/presets";
const now = 100000;
const media = (playing = true): MediaSnapshot => ({
  capturedAtMs: now,
  track: { playing } as MediaSnapshot["track"],
  muted: false,
  volumePercent: 40,
  outputDevice: { id: "speakers", name: "扬声器" },
});
const snapshot = (pluggedIn: boolean | null = false): IslandSnapshot =>
  ({
    microphone: { available: true, apps: ["OBS"] },
    collection: {
      settings: { enabled: true, battery: true },
      latest: {
        capturedAtMs: now,
        battery: { present: true, pluggedIn, charging: pluggedIn, percent: 50 },
      },
    },
  }) as IslandSnapshot;
test("automatic scenes prioritize active recording and playing media, not paused sessions", () => {
  assert.equal(automaticScene(media(), snapshot()), "recording");
  assert.equal(automaticScene(media(), null), "music");
  assert.equal(automaticScene(media(false), null), "idle");
  assert.equal(
    automaticScene(null, {
      ...snapshot(),
      microphone: { available: false, apps: ["stale"] },
    }),
    "idle",
  );
  assert.equal(scenePage("idle", "quota"), "quota");
  assert.equal(scenePage("music", "quota"), "media");
});
test("system hints ignore startup, recovery, unavailable states and sub-percent volume jitter", () => {
  const m = media(),
    s = snapshot();
  const baseline = eventBaseline(m, s, now);
  assert.deepEqual(detectEvents(null, baseline, m, now), []);
  assert.deepEqual(
    detectEvents(
      baseline,
      eventBaseline({ ...m, volumePercent: 40.1 }, s, now),
      m,
      now,
    ),
    [],
  );
  const unavailable = eventBaseline(null, null, now);
  assert.deepEqual(detectEvents(baseline, unavailable, null, now), []);
  assert.deepEqual(detectEvents(unavailable, baseline, m, now), []);
  assert.equal(eventBaseline(m, s, now + 100000).plugged, null);
  assert.equal(
    eventBaseline({ ...m, volumePercent: NaN }, s, now).volume,
    null,
  );
});
test("volume and mute coalesce, output switches suppress misleading volume changes, power remains independent", () => {
  const m = media(),
    baseline = eventBaseline(m, snapshot(), now);
  const muted = { ...m, muted: true, volumePercent: 80 };
  const events = detectEvents(
    baseline,
    eventBaseline(muted, snapshot(), now),
    muted,
    now,
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].title, "系统已静音");
  assert.equal(events[0].value, 0);
  const device = {
    ...m,
    volumePercent: 90,
    outputDevice: { id: "headphones", name: "耳机" },
  };
  assert.deepEqual(
    detectEvents(
      baseline,
      eventBaseline(device, snapshot(true), now),
      device,
      now,
    ).map((e) => e.kind),
    ["device", "power"],
  );
  const unknown = snapshot(null);
  assert.deepEqual(
    detectEvents(baseline, eventBaseline(m, unknown, now), m, now),
    [],
  );
});
test("manual presets override automatic mode while old preferences migrate safely", () => {
  assert.equal(parsePreferences(null).automatic, true);
  assert.equal(
    parsePreferences(
      '{"automatic":false,"eventHints":false,"avoidFullscreen":false}',
    ).automatic,
    false,
  );
  assert.equal(applyPreset(defaultPreferences, "music").automatic, false);
  assert.equal(
    restoreLayout(
      parsePreferences(JSON.stringify(applyPreset(defaultPreferences, "work"))),
    ).automatic,
    true,
  );
});
