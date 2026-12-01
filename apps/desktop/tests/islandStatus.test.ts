import { test } from "node:test";
import assert from "node:assert/strict";
import {
  batteryStatus,
  islandNotices,
  quotaSummary,
  widgetValue,
  type IslandSnapshot,
  parsePreferences,
} from "../src/island/model";
import { appendTrend, trendPath } from "../src/island/trends";
const source = () =>
  ({
    collection: {
      settings: { enabled: true, cpu: true, ram: true, battery: true },
      latest: {
        capturedAtMs: 10000,
        cpuPercent: 0,
        memoryUsedBytes: 50,
        memoryTotalBytes: 100,
        battery: {
          present: true,
          percent: 15,
          pluggedIn: false,
          charging: false,
        },
      },
    },
    quota: {
      enabled: ["codex"],
      latest: [
        {
          provider: "codex",
          at: 10000,
          error: null,
          reading: { windows: [{ id: "a", name: "5小时", remaining: 5 }] },
        },
      ],
      previousReadings: {},
    },
  }) as unknown as IslandSnapshot;
test("battery and quota widgets are independent, retain zero and label previous quota", () => {
  const snapshot = source();
  assert.equal(widgetValue("battery", snapshot, 12000), "15%");
  assert.equal(widgetValue("quota", snapshot, 12000), "已用 95%");
  snapshot.collection.settings.enabled = false;
  assert.equal(widgetValue("battery", snapshot, 12000), "—");
  assert.equal(widgetValue("quota", snapshot, 12000), "已用 95%");
  snapshot.quota.latest[0].at = 13000;
  assert.equal(quotaSummary(snapshot.quota, 12000)?.stale, true);
  assert.equal(widgetValue("quota", snapshot, 12000), "上次 已用 95%");
  assert.deepEqual(
    parsePreferences('{"widgets":["battery","quota"]}').widgets,
    ["battery", "quota"],
  );
});
test("side notices require fresh confirmed low states and clear on charging or stale data", () => {
  const snapshot = source();
  assert.deepEqual(
    islandNotices(snapshot, 12000).map((n) => n.id),
    ["battery", "quota"],
  );
  snapshot.collection.latest!.battery!.charging = true;
  assert.deepEqual(
    islandNotices(snapshot, 12000).map((n) => n.id),
    ["quota"],
  );
  snapshot.quota.latest[0].error = "offline";
  assert.deepEqual(islandNotices(snapshot, 12000), []);
  snapshot.collection.latest!.battery!.charging = false;
  assert.deepEqual(islandNotices(snapshot, 20000), []);
  snapshot.collection.latest!.battery!.percent = 0;
  assert.equal(batteryStatus(snapshot, 12000)?.percent, 0);
});
test("quota summary considers every window and prefers current readings without averaging accounts", () => {
  const snapshot = source();
  snapshot.quota.latest[0].reading!.windows = Array.from(
    { length: 8 },
    (_, i) => ({
      id: String(i),
      name: String(i),
      remaining: i === 7 ? 0 : 90,
      resetsAt: null,
    }),
  );
  assert.equal(quotaSummary(snapshot.quota, 12000)?.remaining, 0);
  snapshot.quota.enabled = [];
  assert.equal(quotaSummary(snapshot.quota, 12000), null);
});
test("system trends preserve zeros, gaps, duplicate sampling and the two-minute bound", () => {
  const snapshot = source();
  let points = appendTrend([], snapshot, 12000);
  assert.equal(points[0].cpu, 0);
  assert.equal(points[0].memory, 50);
  points = appendTrend(points, snapshot, 13000);
  assert.equal(points.length, 1);
  snapshot.collection.latest!.capturedAtMs = 14000;
  snapshot.collection.latest!.cpuPercent = 100;
  points = appendTrend(points, snapshot, 14000);
  assert.match(trendPath(points, "cpu", 14000), /^M.*L/);
  snapshot.collection.settings.cpu = false;
  snapshot.collection.latest!.capturedAtMs = 16000;
  points = appendTrend(points, snapshot, 16000);
  assert.equal(points.at(-1)?.cpu, null);
  snapshot.collection.settings.cpu = true;
  snapshot.collection.latest!.capturedAtMs = 18000;
  points = appendTrend(points, snapshot, 18000);
  assert.equal((trendPath(points, "cpu", 18000).match(/M/g) || []).length, 2);
  points = appendTrend(points, snapshot, 150000);
  assert.ok(points.every((p) => p.at >= 30000));
  assert.equal(points.at(-1)?.cpu, null);
  assert.equal(trendPath(points, "cpu", 150000), "");
});
