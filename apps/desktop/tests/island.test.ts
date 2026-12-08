import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import IslandClock from "../src/island/IslandClock";
import {
  byteRate,
  combinedIoRate,
  compactGigabytes,
  compactIslandWidth,
  currentSample,
  focusCompactMinutes,
  focusRemaining,
  glassTextures,
  glassTintAlpha,
  parsePreferences,
  percent,
  quotaCards,
  shaderStyles,
  timerLabel,
  type IslandSnapshot,
  defaultPreferences,
  islandSize,
  widgetDetail,
  widgetValue,
  reorderWidget,
  groupedWidgets,
  groupMembers,
  reorderWidgetGroup,
} from "../src/island/model";
import { formatFileSize, previewClipText } from "../src/island/useShelf";
import {
  buildQuotaRingCards,
  ringToneColor,
  shortResetDuration,
} from "../src/island/quotaRingModel";
import type { QuotaStatus } from "@tracel/quota/local";

test("island clock, date and weekday use the calendar zone at midnight", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key: string) => key === "tracel.calendar.timeZone" ? "Etc/GMT-8" : null },
  });
  try {
    const now = Date.UTC(2026, 11, 8, 16);
    const markup = renderToStaticMarkup(createElement(IslandClock, { now, onOpenTimeline: () => {} }));
    assert.match(markup, /dateTime="2026-12-08T16:00:00\.000Z">00:00<\/time>/i);
    assert.match(markup, /class="island-date">12月9日<\/span>/);
    assert.match(markup, /class="island-weekday">周三<\/span>/);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("I/O widgets share one symbol, retain group position and order values up then down", () => {
  assert.deepEqual(
    groupedWidgets([
      "diskRead",
      "gpu",
      "networkDown",
      "cpu",
      "networkUp",
      "diskWrite",
      "memory",
    ]),
    [
      { id: "disk", widgets: ["diskWrite", "diskRead"], dragId: "diskRead" },
      { id: "gpu", widgets: ["gpu"], dragId: "gpu" },
      {
        id: "network",
        widgets: ["networkUp", "networkDown"],
        dragId: "networkDown",
      },
      { id: "cpu", widgets: ["cpu"], dragId: "cpu" },
      { id: "memory", widgets: ["memory"], dragId: "memory" },
    ],
  );
  assert.deepEqual(groupedWidgets(["networkDown", "diskWrite"]), [
    { id: "network", widgets: ["networkDown"], dragId: "networkDown" },
    { id: "disk", widgets: ["diskWrite"], dragId: "diskWrite" },
  ]);
  assert.deepEqual(groupMembers("networkDown"), ["networkUp", "networkDown"]);
  assert.deepEqual(groupMembers("diskRead"), ["diskWrite", "diskRead"]);
});

test("moving an I/O widget moves its selected partner without changing selections", () => {
  const widgets = [
    "networkDown",
    "cpu",
    "networkUp",
    "diskWrite",
    "diskRead",
    "gpu",
  ] as const;
  assert.deepEqual(reorderWidgetGroup([...widgets], "networkUp", "gpu"), [
    "cpu",
    "diskWrite",
    "diskRead",
    "networkDown",
    "networkUp",
    "gpu",
  ]);
  assert.deepEqual(reorderWidgetGroup([...widgets], "diskRead", "networkUp"), [
    "diskWrite",
    "diskRead",
    "networkDown",
    "cpu",
    "networkUp",
    "gpu",
  ]);
  assert.deepEqual(reorderWidgetGroup(["networkDown", "cpu"], "networkUp"), [
    "cpu",
    "networkDown",
  ]);
  assert.deepEqual(
    reorderWidgetGroup([...widgets], "networkDown", "networkUp"),
    widgets,
  );
  assert.deepEqual(reorderWidgetGroup(["cpu"], "diskRead", "cpu"), ["cpu"]);
});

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
    ...defaultPreferences,
  });
  assert.deepEqual(parsePreferences('{"dock":"bottom","theme":"cream"}'), {
    ...defaultPreferences,
    dock: "bottom",
    theme: "cream",
  });
  assert.equal(parsePreferences('{"islandLyrics":false}').islandLyrics, false);
  assert.equal(parsePreferences('{"islandLyrics":"invalid"}').islandLyrics, true);
});

test("island sizing bounds old preferences, invalid values and oversized gestures", () => {
  assert.deepEqual(islandSize(NaN, Infinity), { width: 460, height: 320 });
  assert.deepEqual(islandSize(-1, 9000), { width: 340, height: 600 });
  assert.deepEqual(parsePreferences('{"width":530,"height":400}'), {
    ...defaultPreferences,
    width: 530,
  });
});

test("island material settings migrate old height and validate widget identities without losing order", () => {
  const preferences = parsePreferences(
    JSON.stringify({
      height: 600,
      glass: true,
      shader: "yes",
      showBorder: false,
      shaderBlur: -5,
      overlayBlur: 99,
      widgets: ["gpu", "cpu", "gpu", "invalid", "networkDown"],
      widgetLayout: "stacked",
    }),
  );
  assert.equal("height" in preferences, false);
  assert.equal(preferences.glass, true);
  assert.equal(preferences.shader, false);
  assert.equal(preferences.showBorder, false);
  assert.equal(preferences.shaderBlur, 0);
  assert.equal(preferences.overlayBlur, 32);
  assert.equal(preferences.widgetLayout, "inline");
  assert.equal(defaultPreferences.showBorder, true);
  assert.equal(parsePreferences('{"showBorder":"no"}').showBorder, true);
  assert.deepEqual(preferences.widgets, ["gpu", "cpu", "networkDown"]);
  assert.equal(
    parsePreferences('{"shaderBlur":"12","overlayBlur":null}').shaderBlur,
    8,
  );
  assert.equal(
    parsePreferences('{"shaderBlur":"12","overlayBlur":null}').overlayBlur,
    12,
  );
  assert.deepEqual(reorderWidget(["cpu", "gpu", "memory"], "memory", "cpu"), [
    "memory",
    "cpu",
    "gpu",
  ]);
});

test("collapsed widgets show only fresh enabled source data and preserve observed zeros", () => {
  const snapshot = {
    collection: {
      settings: {
        enabled: true,
        cpu: true,
        gpu: true,
        ram: true,
        network: true,
        disk: true,
      },
      latest: {
        capturedAtMs: 20_000,
        cpuPercent: 0,
        gpus: [{ utilizationPercent: 0 }, { utilizationPercent: 62 }],
        memoryUsedBytes: 0,
        memoryTotalBytes: 1000,
        networkReceiveBytesPerSecond: 1024,
        networkSendBytesPerSecond: 0,
        diskReadBytesPerSecond: 0,
        diskWriteBytesPerSecond: 1048576,
      },
    },
  } as IslandSnapshot;
  assert.equal(widgetValue("cpu", snapshot, 22_000), "0%");
  assert.equal(widgetValue("gpu", snapshot, 22_000), "62%");
  assert.equal(widgetValue("memory", snapshot, 22_000), "0%");
  assert.equal(widgetValue("networkDown", snapshot, 22_000), "1.0 KB/s");
  assert.equal(widgetValue("networkUp", snapshot, 22_000), "0 B/s");
  assert.equal(widgetValue("diskRead", snapshot, 22_000), "0 B/s");
  assert.equal(widgetValue("diskWrite", snapshot, 22_000), "1.0 MB/s");
  snapshot.collection.settings.gpu = false;
  assert.equal(widgetValue("gpu", snapshot, 22_000), "—");
  assert.equal(widgetValue("cpu", snapshot, 28_001), "—");
  snapshot.collection.settings.enabled = false;
  assert.equal(widgetValue("networkDown", snapshot, 22_000), "—");
});

test("shelf preferences and formatting helpers handle pages, file sizes and clip previews", () => {
  const shelfPrefs = parsePreferences(JSON.stringify({ startPage: "shelf" }));
  assert.equal(shelfPrefs.startPage, "shelf");
  assert.equal(formatFileSize(512, "doc", true), "512 B");
  assert.equal(formatFileSize(2048, "image", true), "2.0 KB");
  assert.equal(formatFileSize(3 * 1024 * 1024, "video", true), "3.0 MB");
  assert.equal(formatFileSize(null, "folder", true), "文件夹");
  assert.equal(formatFileSize(1024, "doc", false), "已移动");
  assert.equal(previewClipText("  hello\n\tworld   foo "), "hello world foo");
});

test("quota ring model groups Codex, Cursor 3-ring, and Antigravity split cards accurately", () => {
  const now = 1_700_000_000_000;
  const status: QuotaStatus = {
    databasePath: "",
    enabled: ["codex", "cursor", "antigravity"],
    busy: [],
    queued: [],
    storageError: null,
    revision: 1,
    historyCursor: 0,
    nextCheckAt: {},
    firstObservationAt: null,
    previousReadings: {},
    latest: [
      {
        provider: "codex",
        at: now - 10_000,
        durationMs: 100,
        executable: null,
        errorCode: null,
        error: null,
        reading: {
          accountId: "c1",
          accountName: "dev@codex",
          plan: "plus",
          resetCredits: null,
          windows: [
            { id: "codex:10080", name: "Codex · 每周", remaining: 64, resetsAt: now + 7200_000, cadence: "weekly" },
            { id: "codex:300", name: "Codex · 5 小时", remaining: 88, resetsAt: now + 1800_000, cadence: "fiveHours" },
          ],
        },
      },
      {
        provider: "cursor",
        at: now - 10_000,
        durationMs: 100,
        executable: null,
        errorCode: null,
        error: null,
        reading: {
          accountId: "u1",
          accountName: "dev@cursor",
          plan: "pro",
          resetCredits: null,
          windows: [
            { id: "apiPercentUsed", name: "API 模型", remaining: 40, resetsAt: null },
            { id: "totalPercentUsed", name: "套餐总额度", remaining: 75, resetsAt: null },
            { id: "autoPercentUsed", name: "Auto", remaining: 90, resetsAt: null },
          ],
        },
      },
      {
        provider: "antigravity",
        at: now - 700_000,
        durationMs: 100,
        executable: null,
        errorCode: null,
        error: null,
        reading: {
          accountId: "cli",
          accountName: "local",
          plan: "",
          resetCredits: null,
          windows: [
            { id: "gemini-weekly", name: "Gemini Models · 每周", remaining: 70, resetsAt: null, cadence: "weekly" },
            { id: "gemini-5h", name: "Gemini Models · 5 小时", remaining: 92, resetsAt: null, cadence: "fiveHours" },
            { id: "claude-weekly", name: "Claude · 每周", remaining: 50, resetsAt: null, cadence: "weekly" },
            { id: "claude-5h", name: "Claude · 5 小时", remaining: 12, resetsAt: null, cadence: "fiveHours" },
          ],
        },
      },
    ],
  };

  const cards = buildQuotaRingCards(status, now);
  assert.equal(cards.length, 4);

  assert.equal(cards[0].brand, "codex");
  assert.deepEqual(cards[0].rings.map((r) => r.label), ["5小时", "每周"]);

  assert.equal(cards[1].brand, "cursor");
  assert.deepEqual(cards[1].rings.map((r) => r.label), ["总额", "Auto", "API"]);

  assert.equal(cards[2].brand, "antigravity");
  assert.equal(cards[2].stale, true);
  assert.deepEqual(cards[2].rings.map((r) => r.label), ["5小时", "每周"]);

  assert.equal(cards[3].brand, "antigravity-claude");
  assert.equal(cards[3].title, "Claude");
  assert.equal(cards[3].subtitle, "Antigravity");
  assert.equal(ringToneColor(12, "#ff8a5b"), "#ff9f0a");
  assert.equal(ringToneColor(4, "#ff8a5b"), "#ff453a");
});

test("quota ring normalization, short reset durations and compactQuotaLabels default work as expected", () => {
  const now = 1_700_000_000_000;
  assert.equal(defaultPreferences.compactQuotaLabels, false);
  assert.equal(
    parsePreferences(JSON.stringify({ compactQuotaLabels: true })).compactQuotaLabels,
    true,
  );
  assert.equal(shortResetDuration(now + (4 * 60 + 27) * 60_000, false, now), "4h 27m");
  assert.equal(shortResetDuration(now + (3 * 24 + 5) * 3_600_000, false, now), "3d 5h");
  assert.equal(shortResetDuration(now + 45 * 60_000, false, now), "45m");
  assert.equal(shortResetDuration(now + 20_000, false, now), "<1m");
  assert.equal(shortResetDuration(now + 60_000, true, now), "");
  assert.equal(shortResetDuration(null, false, now), "");

  const cards = buildQuotaRingCards(
    {
      databasePath: "",
      enabled: ["antigravity"],
      busy: [],
      queued: [],
      storageError: null,
      revision: 1,
      historyCursor: 0,
      nextCheckAt: {},
      firstObservationAt: null,
      previousReadings: {},
      latest: [
        {
          provider: "antigravity",
          at: now - 5_000,
          durationMs: 50,
          executable: null,
          errorCode: null,
          error: null,
          reading: {
            accountId: "cli",
            accountName: "local",
            plan: "",
            resetCredits: null,
            windows: [
              { id: "g-5h", name: "Gemini · Five hour limit remaining", remaining: 82, resetsAt: null },
              { id: "g-wk", name: "Gemini · Weekly limit remaining", remaining: 60, resetsAt: null },
            ],
          },
        },
      ],
    },
    now,
  );
  assert.deepEqual(cards[0].rings.map((r) => r.label), ["5小时", "每周"]);
});

test("compactIslandWidth keeps idle widgets tight and caps long music titles/lyrics", () => {
  const idleNoWidgets = compactIslandWidth({
    transient: false,
    attached: false,
    compactMusic: false,
    hasLyrics: false,
    stackedWidgets: false,
    hasWidgets: false,
    clockWidth: 42,
    widgetsWidth: 0,
    musicContentWidth: 0,
    micVisible: false,
    badgeVisible: false,
  });
  assert.equal(idleNoWidgets, 88);

  const idleWithWidgets = compactIslandWidth({
    transient: false,
    attached: false,
    compactMusic: false,
    hasLyrics: false,
    stackedWidgets: false,
    hasWidgets: true,
    clockWidth: 40,
    widgetsWidth: 106,
    musicContentWidth: 0,
    micVisible: false,
    badgeVisible: false,
  });
  assert.equal(idleWithWidgets, 186);

  const longSongNoLyrics = compactIslandWidth({
    transient: false,
    attached: false,
    compactMusic: true,
    hasLyrics: false,
    stackedWidgets: false,
    hasWidgets: false,
    clockWidth: 40,
    widgetsWidth: 0,
    musicContentWidth: 620,
    micVisible: false,
    badgeVisible: false,
  });
  assert.equal(longSongNoLyrics, 282);

  const shortSongNoLyrics = compactIslandWidth({
    transient: false,
    attached: false,
    compactMusic: true,
    hasLyrics: false,
    stackedWidgets: false,
    hasWidgets: false,
    clockWidth: 40,
    widgetsWidth: 0,
    musicContentWidth: 130,
    micVisible: false,
    badgeVisible: false,
  });
  assert.equal(shortSongNoLyrics, 220);

  const longSongWithLyrics = compactIslandWidth({
    transient: false,
    attached: false,
    compactMusic: true,
    hasLyrics: true,
    stackedWidgets: false,
    hasWidgets: false,
    clockWidth: 40,
    widgetsWidth: 0,
    musicContentWidth: 500,
    micVisible: false,
    badgeVisible: false,
  });
  assert.equal(longSongWithLyrics, 314);
});

test("spectrum preferences validate and clamp tuning parameters", () => {
  assert.equal(defaultPreferences.spectrumGain, 100);
  assert.equal(defaultPreferences.spectrumSmoothing, 0);
  assert.equal(defaultPreferences.spectrumContrast, 2);

  const clamped = parsePreferences(
    JSON.stringify({
      spectrumGain: 999,
      spectrumSmoothing: -20,
      spectrumContrast: 1.56,
    }),
  );
  assert.equal(clamped.spectrumGain, 200);
  assert.equal(clamped.spectrumSmoothing, 0);
  assert.equal(clamped.spectrumContrast, 1.6);

  const fallback = parsePreferences(
    JSON.stringify({
      spectrumGain: "invalid",
      spectrumSmoothing: null,
      spectrumContrast: Number.NaN,
    }),
  );
  assert.equal(fallback.spectrumGain, 100);
  assert.equal(fallback.spectrumSmoothing, 0);
  assert.equal(fallback.spectrumContrast, 2);
});

test("verboseWidgets preference, compact parameter formatting and widgetDetail respect source flags and freshness", () => {
  assert.equal(defaultPreferences.verboseWidgets, true);
  assert.equal(parsePreferences('{"verboseWidgets":false}').verboseWidgets, false);
  assert.equal(parsePreferences('{"verboseWidgets":"invalid"}').verboseWidgets, true);

  const GB = 1024 ** 3;
  const MB = 1024 ** 2;
  assert.equal(compactGigabytes(13.4 * GB), "13.4G");
  assert.equal(compactGigabytes(4.5 * GB), "4.5G");
  assert.equal(compactGigabytes(4 * GB), "4G");
  assert.equal(compactGigabytes(128 * GB), "128G");
  assert.equal(compactGigabytes(512 * MB), "512M");
  assert.equal(compactGigabytes(0), "0G");
  for (const bad of [null, undefined, NaN, Infinity, -1]) {
    assert.equal(compactGigabytes(bad), null);
  }

  const snapshot = {
    collection: {
      settings: {
        enabled: true,
        cpu: true,
        ram: true,
        gpu: true,
      },
      latest: {
        capturedAtMs: 20_000,
        cpuPercent: 36,
        cpuFrequencyMhz: 4000,
        memoryUsedBytes: 13.4 * GB,
        memoryTotalBytes: 32 * GB,
        gpus: [
          { utilizationPercent: 8, dedicatedUsedBytes: 0, sharedUsedBytes: 1.2 * GB },
          { utilizationPercent: 45, dedicatedUsedBytes: 4.5 * GB, sharedUsedBytes: 0.3 * GB },
        ],
      },
    },
  } as IslandSnapshot;

  assert.equal(widgetDetail("cpu", snapshot, 22_000, defaultPreferences), null);
  assert.equal(widgetDetail("memory", snapshot, 22_000, defaultPreferences), "13.4G");
  assert.equal(widgetDetail("gpu", snapshot, 22_000, defaultPreferences), "4.5G");
  assert.equal(widgetDetail("battery", snapshot, 22_000, defaultPreferences), null);

  const compactPrefs = { ...defaultPreferences, verboseWidgets: false };
  assert.equal(widgetDetail("cpu", snapshot, 22_000, compactPrefs), null);
  assert.equal(widgetDetail("memory", snapshot, 22_000, compactPrefs), null);
  assert.equal(widgetDetail("gpu", snapshot, 22_000, compactPrefs), null);

  // Integrated GPU fallback when dedicated VRAM is 0
  snapshot.collection.latest!.gpus = [
    { id: "igpu", name: "iGPU", engines: [], utilizationPercent: 18, dedicatedUsedBytes: 0, sharedUsedBytes: 1.2 * GB },
  ];
  assert.equal(widgetDetail("gpu", snapshot, 22_000, defaultPreferences), "1.2G");

  // Source flags and staleness
  assert.equal(widgetDetail("cpu", snapshot, 22_000, defaultPreferences), null);
  assert.equal(widgetDetail("memory", snapshot, 28_001, defaultPreferences), null);
});

test("widgetClickNavigation, focusMinutes and compact focus pill helpers validate and size cleanly", () => {
  assert.equal(defaultPreferences.widgetClickNavigation, true);
  assert.equal(defaultPreferences.focusMinutes, 25);

  const custom = parsePreferences(
    JSON.stringify({
      widgetClickNavigation: false,
      focusMinutes: 45,
    }),
  );
  assert.equal(custom.widgetClickNavigation, false);
  assert.equal(custom.focusMinutes, 45);

  for (const valid of [15, 25, 45, 60]) {
    assert.equal(
      parsePreferences(JSON.stringify({ focusMinutes: valid })).focusMinutes,
      valid,
    );
  }
  const fallback = parsePreferences(
    JSON.stringify({
      widgetClickNavigation: "yes",
      focusMinutes: 30,
    }),
  );
  assert.equal(fallback.widgetClickNavigation, true);
  assert.equal(fallback.focusMinutes, 25);

  assert.equal(focusCompactMinutes(25 * 60), "25m");
  assert.equal(focusCompactMinutes(17 * 60 + 1), "18m");
  assert.equal(focusCompactMinutes(15), "1m");
  assert.equal(focusCompactMinutes(0), "0m");

  const baseWidth = compactIslandWidth({
    transient: false,
    attached: false,
    compactMusic: false,
    hasLyrics: false,
    stackedWidgets: false,
    hasWidgets: true,
    clockWidth: 42,
    widgetsWidth: 60,
    musicContentWidth: 0,
    micVisible: false,
    badgeVisible: false,
    focusVisible: false,
  });
  const withFocus = compactIslandWidth({
    transient: false,
    attached: false,
    compactMusic: false,
    hasLyrics: false,
    stackedWidgets: false,
    hasWidgets: true,
    clockWidth: 42,
    widgetsWidth: 60,
    musicContentWidth: 0,
    micVisible: false,
    badgeVisible: false,
    focusVisible: true,
  });
  assert.equal(withFocus - baseWidth, 58);
});

test("combinedIoRate sums network and disk throughput safely and scale/shaderStyle preferences validate cleanly", () => {
  const snapshot = {
    collection: {
      settings: {
        enabled: true,
        network: true,
        disk: true,
      },
      latest: {
        capturedAtMs: 20_000,
        networkReceiveBytesPerSecond: 1536,
        networkSendBytesPerSecond: 512,
        diskReadBytesPerSecond: 0,
        diskWriteBytesPerSecond: 2048,
      },
    },
  } as IslandSnapshot;
  assert.equal(combinedIoRate("network", snapshot, 22_000), "2.0 KB/s");
  assert.equal(combinedIoRate("disk", snapshot, 22_000), "2.0 KB/s");
  snapshot.collection.latest!.networkReceiveBytesPerSecond = null;
  assert.equal(combinedIoRate("network", snapshot, 22_000), "512 B/s");
  snapshot.collection.latest!.networkSendBytesPerSecond = null;
  assert.equal(combinedIoRate("network", snapshot, 22_000), "—");
  snapshot.collection.settings.disk = false;
  assert.equal(combinedIoRate("disk", snapshot, 22_000), "—");

  assert.equal(defaultPreferences.scale, 100);
  assert.equal(defaultPreferences.shaderStyle, "aurora");
  assert.equal(parsePreferences(JSON.stringify({ scale: 50 })).scale, 75);
  assert.equal(parsePreferences(JSON.stringify({ scale: 220 })).scale, 150);
  assert.equal(parsePreferences(JSON.stringify({ scale: 125 })).scale, 125);
  assert.equal(parsePreferences(JSON.stringify({ scale: "bad" })).scale, 100);
  for (const style of shaderStyles) {
    assert.equal(
      parsePreferences(JSON.stringify({ shaderStyle: style })).shaderStyle,
      style,
    );
  }
  assert.equal(
    parsePreferences(JSON.stringify({ shaderStyle: "unknown" })).shaderStyle,
    "aurora",
  );
  assert.equal(defaultPreferences.glassTransparency, 65);
  assert.equal(defaultPreferences.glassTexture, "frosted");
  assert.equal(defaultPreferences.glassSheen, 50);
  assert.equal(parsePreferences(JSON.stringify({ glassTransparency: 5 })).glassTransparency, 15);
  assert.equal(parsePreferences(JSON.stringify({ glassTransparency: 99 })).glassTransparency, 90);
  assert.equal(parsePreferences(JSON.stringify({ glassSheen: -10 })).glassSheen, 0);
  assert.equal(parsePreferences(JSON.stringify({ glassSheen: 150 })).glassSheen, 100);
  for (const texture of glassTextures) {
    assert.equal(
      parsePreferences(JSON.stringify({ glassTexture: texture })).glassTexture,
      texture,
    );
  }
  assert.equal(
    parsePreferences(JSON.stringify({ glassTexture: "invalid" })).glassTexture,
    "frosted",
  );
  assert.ok(glassTintAlpha("midnight", 90) < glassTintAlpha("midnight", 65));
  assert.ok(glassTintAlpha("midnight", 65) < glassTintAlpha("midnight", 15));
  assert.ok(glassTintAlpha("cream", 90) < glassTintAlpha("cream", 15));
});
