import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultPreferences,
  parsePreferences,
  widgetValue,
  type IslandSnapshot,
} from "../src/island/model";
import { providerQuota, resetLabel } from "../src/island/quotaWidgets";
import {
  applyPreset,
  restoreLayout,
  matchesPreset,
} from "../src/island/presets";
import {
  activityCandidates,
  emptyQueue,
  reconcileQueue,
  suppressActivity,
} from "../src/island/activityQueue";
const now = 1_000_000;
function snapshot(): IslandSnapshot {
  const reading = {
    accountId: "account-a",
    accountName: "Local",
    plan: "",
    resetCredits: null,
    windows: [
      { id: "five", name: "5小时", remaining: 5, resetsAt: now + 3_600_000 },
      { id: "week", name: "每周", remaining: 70, resetsAt: now + 86_400_000 },
    ],
  };
  return {
    collection: {
      settings: { enabled: true, battery: true },
      latest: {
        capturedAtMs: now,
        battery: {
          present: true,
          percent: 15,
          pluggedIn: false,
          charging: false,
        },
      },
    },
    quota: {
      enabled: ["codex", "cursor"],
      latest: [
        { provider: "codex", at: now, error: null, reading },
        {
          provider: "cursor",
          at: now,
          error: null,
          reading: {
            ...reading,
            accountId: "cursor-a",
            windows: [
              { id: "month", name: "每月", remaining: 45, resetsAt: null },
            ],
          },
        },
      ],
      previousReadings: {},
    },
    microphone: { available: true, apps: ["Recorder.exe", "Recorder.exe"] },
  } as unknown as IslandSnapshot;
}
test("provider widgets keep independent explicit windows and never substitute a missing fixed window", () => {
  const s = snapshot();
  const prefs = parsePreferences(
    JSON.stringify({
      widgets: ["quota:codex", "quota:cursor"],
      quotaWindows: { codex: "week", cursor: "month" },
    }),
  );
  assert.equal(widgetValue("quota:codex", s, now, prefs), "30%");
  assert.equal(widgetValue("quota:cursor", s, now, prefs), "55%");
  assert.equal(
    providerQuota(s.quota, "codex", undefined, now)?.windowId,
    "five",
  );
  s.quota.latest[0].reading!.windows =
    s.quota.latest[0].reading!.windows.filter((w) => w.id !== "week");
  assert.equal(widgetValue("quota:codex", s, now, prefs), "—");
  s.quota.enabled = ["cursor"];
  assert.equal(providerQuota(s.quota, "codex", undefined, now), null);
});
test("reset countdown uses reported dates without refilling quota or treating retained values as live", () => {
  const s = snapshot();
  const detail = providerQuota(s.quota, "codex", "five", now)!;
  assert.equal(resetLabel(detail, now), "1 小时后重置");
  assert.equal(
    resetLabel({ ...detail, resetsAt: now + 59000 }, now),
    "不足 1 分钟重置",
  );
  assert.equal(
    resetLabel({ ...detail, resetsAt: now - 1 }, now),
    "等待额度刷新",
  );
  assert.equal(detail.remaining, 5);
  assert.equal(resetLabel({ ...detail, resetsAt: null }, now), "重置时间未知");
  s.quota.previousReadings.codex = {
    at: now,
    reading: s.quota.latest[0].reading!,
  };
  s.quota.latest[0].reading = null;
  s.quota.latest[0].error = "offline";
  assert.equal(providerQuota(s.quota, "codex", "five", now)?.stale, true);
  assert.equal(
    resetLabel(providerQuota(s.quota, "codex", "five", now), now),
    "上次读数",
  );
  assert.equal(
    providerQuota(snapshot().quota, "codex", "five", now - 1)?.stale,
    true,
  );
});
test("presets preserve appearance and pinned windows, support persisted undo and do not erase undo on repeated apply", () => {
  const original = {
    ...defaultPreferences,
    width: 620,
    glass: true,
    widgets: ["quota:codex", "cpu"] as typeof defaultPreferences.widgets,
    quotaWindows: { codex: "week" },
  };
  const work = applyPreset(original, "work");
  assert.ok(matchesPreset(work, "work"));
  assert.equal(work.width, 620);
  assert.equal(work.glass, true);
  assert.equal(work.compactMedia, false);
  assert.deepEqual(work.quotaWindows, { codex: "week" });
  assert.equal(applyPreset(work, "work"), work);
  const saved = parsePreferences(JSON.stringify(work));
  const restored = restoreLayout(saved);
  assert.deepEqual(restored.widgets, original.widgets);
  assert.equal(restored.startPage, original.startPage);
  assert.equal(restored.width, 620);
  assert.equal(restored.compactMedia, true);
  assert.deepEqual(original.widgets, ["quota:codex", "cpu"]);
  const malformed = parsePreferences(
    '{"startPage":"unsupported","quotaWindows":{"codex":5,"other":"x"},"previousLayout":{"widgets":["invalid","battery","battery"],"startPage":"overview"}}',
  );
  assert.equal(malformed.startPage, "media");
  assert.deepEqual(malformed.quotaWindows, {});
  assert.deepEqual(malformed.previousLayout?.widgets, ["battery"]);
});
test("activity queue prioritizes real active sources, deduplicates sessions and ignores stale or expired quota windows", () => {
  const s = snapshot();
  const entries = activityCandidates(s, true, now);
  assert.deepEqual(
    entries.map((e) => e.priority),
    [90, 85, 70, 60],
  );
  assert.equal(entries.filter((e) => e.id.startsWith("microphone:")).length, 1);
  const lowBattery = activityCandidates(
    {
      ...s,
      collection: {
        ...s.collection,
        latest: {
          ...s.collection.latest!,
          battery: {
            present: true,
            percent: 5,
            pluggedIn: false,
            charging: false,
          },
        },
      },
    },
    true,
    now,
  );
  assert.equal(lowBattery[0].id, "battery:low");
  s.quota.latest[0].at = now - 700000;
  assert.equal(
    activityCandidates(s, false, now).some((e) => e.page === "quota"),
    false,
  );
  s.quota.latest[0].at = now;
  s.quota.latest[0].reading!.windows[0].resetsAt = now - 1;
  assert.equal(
    activityCandidates(s, false, now).some((e) => e.page === "quota"),
    false,
  );
});
test("dismissal lasts for the active episode, snooze expires and account switches create independent alerts", () => {
  const s = snapshot(),
    candidates = activityCandidates(s, false, now);
  let state = reconcileQueue(emptyQueue(), candidates, now);
  const quotaId = state.entries.find((e) => e.page === "quota")!.id;
  state = suppressActivity(state, quotaId, "dismiss", now);
  state = reconcileQueue(
    state,
    candidates.map((e) => ({ ...e, detail: e.detail + " updated" })),
    now + 1000,
  );
  assert.equal(
    state.entries.some((e) => e.id === quotaId),
    false,
  );
  state = reconcileQueue(
    state,
    candidates.filter((e) => e.id !== quotaId),
    now + 2000,
  );
  state = reconcileQueue(state, candidates, now + 3000);
  assert.ok(state.entries.some((e) => e.id === quotaId));
  state = suppressActivity(state, quotaId, "snooze", now + 3000);
  state = reconcileQueue(state, candidates, now + 602999);
  assert.equal(
    state.entries.some((e) => e.id === quotaId),
    false,
  );
  state = reconcileQueue(state, candidates, now + 603000);
  assert.ok(state.entries.some((e) => e.id === quotaId));
  state = suppressActivity(state, quotaId, "dismiss", now + 603000);
  s.quota.latest[0].reading!.accountId = "account-b";
  const changed = activityCandidates(s, false, now);
  state = reconcileQueue(state, changed, now + 603001);
  assert.ok(state.entries.some((e) => e.page === "quota"));
  const stable = reconcileQueue(state, changed, now + 603002);
  assert.equal(stable, state);
});

test("scene undo survives cycling every preset and is bounded without mutating prior layouts", () => {
  const original = {
    ...defaultPreferences,
    widgets: [
      "quota:cursor",
      "battery",
      "cpu",
    ] as typeof defaultPreferences.widgets,
  };
  let p = applyPreset(
    applyPreset(applyPreset(original, "work"), "music"),
    "monitor",
  );
  p = parsePreferences(JSON.stringify(p));
  p = restoreLayout(restoreLayout(restoreLayout(p)));
  assert.deepEqual(p.widgets, original.widgets);
  assert.equal(p.previousLayout, null);
  assert.equal(p.layoutHistory.length, 0);
  for (let i = 0; i < 20; i++) p = applyPreset(p, i % 2 ? "work" : "music");
  assert.equal(p.layoutHistory.length, 8);
  assert.deepEqual(original.widgets, ["quota:cursor", "battery", "cpu"]);
});
