import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "../../src/island/island.css";
// Development-only fake IPC. This HTML is not a production build entry.
window.isTauri = true;
const cover = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#115d7b"/><stop offset="1" stop-color="#efbba3"/></linearGradient></defs><path fill="url(#g)" d="M0 0h200v200H0z"/><circle cx="100" cy="100" r="60" fill="#ffffff20"/><text x="100" y="114" text-anchor="middle" font-size="45" fill="white">♫</text></svg>',
);
let track = {
  key: "fixture-song-1",
  source: "cloudmusic.exe",
  songId: 1822506511,
  title: "漫长的旅途 · A Very Long Song Title for Layout Verification",
  artist: "演唱者 / Sample Artist",
  album: "午后的声音",
  playing: false,
  rate: 1,
  positionMs: 0,
  durationMs: 45000,
  canToggle: true,
  canPrevious: true,
  canNext: true,
  canSeek: true,
  artwork: { mime: "image/svg+xml", bytes: Array.from(cover) },
};
const resetBase = Date.now();
let readSnapshot = () => null;
let fixtureOpen = false;
let fixtureMonitor = "display-1";
let captured = Date.now();
let outputVolume = 45;
let outputMuted = false;
let failMediaRead = false;
let failMediaControl = false;
let outputDevice = { id: "speaker", name: "模拟扬声器" };
const perfHistory = Array.from({ length: 48 }, (_, i) => {
  const t = Date.now() - (47 - i) * 1000;
  return {
    atMs: t,
    cpuPercent: 18 + Math.round(24 * Math.abs(Math.sin(i * 0.25))),
    gpuPercent: 12 + Math.round(18 * Math.abs(Math.cos(i * 0.18))),
    ramPercent: 54 + Math.round(6 * Math.sin(i * 0.1)),
    diskReadBps: (2 + 6 * Math.abs(Math.sin(i * 0.3))) * 1024 * 1024,
    diskWriteBps: (0.6 + 2 * Math.abs(Math.cos(i * 0.22))) * 1024 * 1024,
    netRxBps: (1.2 + 3.4 * Math.abs(Math.sin(i * 0.2))) * 1024 * 1024,
    netTxBps: (160 + 240 * Math.abs(Math.cos(i * 0.3))) * 1024,
  };
});
const mockPerformance = () => {
  const now = Date.now();
  const phase = now / 900;
  const cpu = Math.round(22 + 20 * Math.abs(Math.sin(phase)));
  const gpu = Math.round(14 + 16 * Math.abs(Math.cos(phase * 0.7)));
  const ramPct = 56;
  const totalMem = 32 * 1024 ** 3;
  const usedMem = Math.round((totalMem * ramPct) / 100);
  const diskRead = (2.5 + 5 * Math.abs(Math.sin(phase))) * 1024 ** 2;
  const diskWrite = (0.8 + 1.5 * Math.abs(Math.cos(phase))) * 1024 ** 2;
  const netRx = (1.6 + 2.8 * Math.abs(Math.sin(phase * 0.8))) * 1024 ** 2;
  const netTx = (210 + 180 * Math.abs(Math.cos(phase * 1.1))) * 1024;
  perfHistory.push({
    atMs: now,
    cpuPercent: cpu,
    gpuPercent: gpu,
    ramPercent: ramPct,
    diskReadBps: diskRead,
    diskWriteBps: diskWrite,
    netRxBps: netRx,
    netTxBps: netTx,
  });
  while (perfHistory.length > 60) perfHistory.shift();
  const cores = Array.from({ length: 16 }, (_, idx) =>
    Math.min(100, Math.round(10 + 70 * Math.abs(Math.sin(phase + idx * 0.45)))),
  );
  return {
    capturedAtMs: now,
    cpuPercent: cpu,
    cpuKernelPercent: 4.2,
    cpuFrequencyMhz: 3840,
    logicalCores: 16,
    cores,
    corePeaks: cores.map((c) => Math.min(100, c + 12)),
    memoryUsedBytes: usedMem,
    memoryTotalBytes: totalMem,
    memoryCacheBytes: 6.4 * 1024 ** 3,
    memoryKernelBytes: 1.8 * 1024 ** 3,
    memoryFreeBytes: 7.7 * 1024 ** 3,
    gpu: {
      name: "NVIDIA GeForce RTX 4070 Laptop GPU",
      utilizationPercent: gpu,
      temperatureC: 58,
      dedicatedUsedBytes: 3.1 * 1024 ** 3,
      dedicatedTotalBytes: 8 * 1024 ** 3,
      sharedUsedBytes: 0.4 * 1024 ** 3,
      sharedTotalBytes: 16 * 1024 ** 3,
      engines: [
        { name: "3D", utilizationPercent: gpu },
        { name: "视频解码", utilizationPercent: 6 },
        { name: "复制", utilizationPercent: 3 },
      ],
    },
    diskReadBps: diskRead,
    diskWriteBps: diskWrite,
    diskActivePercent: 7,
    volumes: [
      { letter: "C", usedBytes: 245 * 1024 ** 3, totalBytes: 512 * 1024 ** 3 },
      { letter: "D", usedBytes: 680 * 1024 ** 3, totalBytes: 1024 * 1024 ** 3 },
    ],
    netRxBps: netRx,
    netTxBps: netTx,
    netLinkSpeedBps: 1_000_000_000,
    netTotalRxBytes: 4.2 * 1024 ** 3,
    netTotalTxBytes: 980 * 1024 ** 2,
    byCpu: [
      { name: "Code", executable: null, pid: 101, cpuPercent: 11.4, memoryBytes: 1.4 * 1024 ** 3, ioBytesPerSec: 1.2 * 1024 ** 2 },
      { name: "chrome", executable: null, pid: 102, cpuPercent: 6.8, memoryBytes: 2.3 * 1024 ** 3, ioBytesPerSec: 450 * 1024 },
      { name: "cargo", executable: null, pid: 103, cpuPercent: 4.1, memoryBytes: 640 * 1024 ** 2, ioBytesPerSec: 3.1 * 1024 ** 2 },
      { name: "cloudmusic", executable: null, pid: 104, cpuPercent: 1.9, memoryBytes: 320 * 1024 ** 2, ioBytesPerSec: 180 * 1024 },
    ],
    byMemory: [
      { name: "chrome", executable: null, pid: 102, cpuPercent: 6.8, memoryBytes: 2.3 * 1024 ** 3, ioBytesPerSec: 450 * 1024 },
      { name: "Code", executable: null, pid: 101, cpuPercent: 11.4, memoryBytes: 1.4 * 1024 ** 3, ioBytesPerSec: 1.2 * 1024 ** 2 },
      { name: "cargo", executable: null, pid: 103, cpuPercent: 4.1, memoryBytes: 640 * 1024 ** 2, ioBytesPerSec: 3.1 * 1024 ** 2 },
      { name: "cloudmusic", executable: null, pid: 104, cpuPercent: 1.9, memoryBytes: 320 * 1024 ** 2, ioBytesPerSec: 180 * 1024 },
    ],
    byIo: [
      { name: "cargo", executable: null, pid: 103, cpuPercent: 4.1, memoryBytes: 640 * 1024 ** 2, ioBytesPerSec: 3.1 * 1024 ** 2 },
      { name: "Code", executable: null, pid: 101, cpuPercent: 11.4, memoryBytes: 1.4 * 1024 ** 3, ioBytesPerSec: 1.2 * 1024 ** 2 },
      { name: "chrome", executable: null, pid: 102, cpuPercent: 6.8, memoryBytes: 2.3 * 1024 ** 3, ioBytesPerSec: 450 * 1024 },
    ],
    history: [...perfHistory],
  };
};
const snapshot = () => {
  if (track?.playing)
    track.positionMs = Math.min(
      track.durationMs,
      track.positionMs + Date.now() - captured,
    );
  captured = Date.now();
  return {
    capturedAtMs: captured,
    track: track && structuredClone(track),
    volumePercent: outputVolume,
    muted: outputMuted,
    outputDevice,
  };
};
window.__TAURI_INTERNALS__ = {
  invoke: async (command, args) => {
    if (command === "media_now_playing") {
      if (failMediaRead) throw new Error("模拟读取失败");
      return snapshot();
    }
    if (command === "island_snapshot") return structuredClone(readSnapshot());
    if (command === "island_performance") return mockPerformance();
    if (command === "island_is_open") return fixtureOpen;
    if (command === "island_open") {
      fixtureOpen = true;
      return;
    }
    if (command === "island_close") {
      fixtureOpen = false;
      return;
    }
    if (command === "island_display_status") {
      return {
        open: fixtureOpen,
        suppressed: false,
        edge: "top",
        islandX: 0.5,
        islandY: 0.05,
        monitors: [
          {
            id: "display-1",
            label: "显示器 1",
            x: 0,
            y: 0,
            width: 2560,
            height: 1440,
            scaleFactor: 1.5,
            isPrimary: true,
            hasMain: true,
            hasIsland: fixtureOpen && fixtureMonitor === "display-1",
          },
          {
            id: "display-2",
            label: "显示器 2",
            x: 2560,
            y: 0,
            width: 1920,
            height: 1080,
            scaleFactor: 1,
            isPrimary: false,
            hasMain: false,
            hasIsland: fixtureOpen && fixtureMonitor === "display-2",
          },
        ],
      };
    }
    if (command === "island_locate") {
      return {
        suppressed: false,
        monitorLabel: fixtureMonitor === "display-2" ? "显示器 2" : "显示器 1",
      };
    }
    if (command === "island_move_to_monitor") {
      fixtureMonitor = args.monitorId;
      return;
    }
    if (command === "output_spectrum") {
      if (!track?.playing)
        return {
          capturedAtMs: Date.now(),
          bands: null,
          error: "播放已暂停",
        };
      const t = Date.now() / 180;
      return {
        capturedAtMs: Date.now(),
        bands: Array.from({ length: 8 }, (_, i) =>
          Number((0.25 + 0.65 * Math.abs(Math.sin(t + i * 0.7))).toFixed(2)),
        ),
        error: null,
      };
    }
    if (command === "media_lyrics") {
      return {
        synced: true,
        source: "网易云音乐",
        status: "ok",
        plain: "",
        message: null,
        lines: [
          { at: 0, text: "First light over the quiet horizon", translation: "微光漫过宁静的地平线" },
          { at: 4000, text: "Footsteps drifting through the glass avenue", translation: "脚步穿过玻璃般的街道" },
          { at: 9000, text: "Every chord still lingers in the evening air", translation: "每个音符仍在暮色里回响" },
          { at: 15000, text: "Hold the silence until the chorus arrives", translation: "屏息等待副歌悄然降临" },
          { at: 22000, text: "Shadows turn to silver on the water", translation: "水面的倒影渐渐化作银光" },
          { at: 30000, text: "We keep listening before the night fades", translation: "在夜色褪去之前静静聆听" },
        ],
      };
    }
    if (command === "media_control" && track) {
      if (failMediaControl) throw new Error("模拟操作失败");
      snapshot();
      if (args.action === "toggle") track.playing = !track.playing;
      if (args.action === "seek") track.positionMs = args.value;
      if (["next", "previous"].includes(args.action)) {
        track.key += "x";
        track.title = "另一首歌";
        track.positionMs = 0;
      }
      return;
    }
    throw new Error("开发验收页不提供此原生操作");
  },
};
const { default: Island } = await import("../../src/island/Island");
const { defaultPreferences } = await import("../../src/island/model");
const { default: IslandSettings } = await import(
  "../../src/island/IslandSettings"
);
const { useIslandPreferences } = await import("../../src/island/useIsland");
function Fixture() {
  useState(() => {
    if (new URLSearchParams(location.search).has("timer"))
      localStorage.setItem(
        "tracel.island.focus.desktop.v1",
        String(Date.now() + 6000),
      );
    return true;
  });
  const { preferences, change } = useIslandPreferences();
  const setPreferences = (next) =>
    change(typeof next === "function" ? next(preferences) : next);
  const [telemetry, setTelemetry] = useState({
    capturedAtMs: Date.now(),
    cpuPercent: 12,
    memoryUsedBytes: 3 * 1024 ** 3,
    memoryTotalBytes: 8 * 1024 ** 3,
    battery: { present: true, percent: 15, pluggedIn: false, charging: false },
    networkReceiveBytesPerSecond: 1536 * 1024,
    networkSendBytesPerSecond: 128 * 1024,
    diskReadBytesPerSecond: 4 * 1024 ** 2,
    diskWriteBytesPerSecond: 640 * 1024,
  });
  useEffect(() => {
    let index = 0;
    const values = [12, 28, 65, 35, 46, 22, 18, 30];
    const timer = setInterval(
      () =>
        setTelemetry((old) => ({
          ...old,
          capturedAtMs: Date.now(),
          cpuPercent: values[index++ % values.length],
        })),
      2000,
    );
    return () => clearInterval(timer);
  }, []);
  const [mic, setMic] = useState(true);
  const [attached, setAttached] = useState(null);
  const currentSnapshot = {
    collection: {
      settings: {
        enabled: true,
        cpu: true,
        ram: true,
        battery: true,
        network: true,
        disk: true,
      },
      latest: telemetry,
    },
    quota: {
      enabled: ["codex", "cursor"],
      latest: [
        {
          provider: "codex",
          at: telemetry.capturedAtMs,
          error: null,
          reading: {
            accountId: "demo-codex",
            accountName: "演示账号",
            windows: [
              {
                id: "5h",
                name: "5 小时",
                remaining: 5,
                resetsAt: resetBase + 40 * 60_000,
              },
              {
                id: "week",
                name: "每周",
                remaining: 65,
                resetsAt: resetBase + 24 * 60 * 60_000,
              },
            ],
          },
        },
        {
          provider: "cursor",
          at: telemetry.capturedAtMs,
          error: null,
          reading: {
            accountId: "demo-cursor",
            accountName: "演示账号",
            windows: [
              {
                id: "month",
                name: "每月",
                remaining: 38,
                resetsAt: resetBase + 3 * 24 * 60 * 60_000,
              },
            ],
          },
        },
      ],
      previousReadings: {},
    },
    microphone: {
      available: true,
      apps: mic ? ["OBS Studio", "VoiceRecorder.exe"] : [],
    },
  };
  readSnapshot = () => currentSnapshot;
  const settingsMode = new URLSearchParams(location.search).has("settings");
  return (
    <>
      <style>{`body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 30% 30%,#a9c2bd,transparent 50%),linear-gradient(140deg,#203041,#bba99d);font:14px system-ui;color:white}.fixture-toolbar{display:flex;flex-wrap:wrap;gap:8px;padding:20px}.fixture-toolbar button{padding:7px 12px;border-radius:8px;border:0;background:#ffffffcc;color:#151a23}main:not(.island-settings){display:flex;justify-content:center;align-items:flex-start;padding:30px 16px;min-height:500px}body:has(.island-settings){background:#161619}.fixture-label{padding:0 20px;color:#fff;font-size:12px}`}</style>
      <div className="fixture-toolbar">
        <button
          onClick={() =>
            setPreferences((p) => ({
              ...p,
              theme: p.theme === "cream" ? "midnight" : "cream",
            }))
          }
        >
          切换明暗
        </button>
        <button
          onClick={() => setPreferences((p) => ({ ...p, glass: !p.glass }))}
        >
          切换玻璃
        </button>
        <button
          onClick={() =>
            setPreferences((p) => ({
              ...p,
              width: p.width === 340 ? 460 : 340,
            }))
          }
        >
          切换窄宽
        </button>
        <button
          onClick={() =>
            setPreferences((p) => ({
              ...p,
              widgets: p.widgets.length
                ? []
                : [
                    "cpu",
                    "memory",
                    "networkDown",
                    "networkUp",
                    "diskRead",
                    "diskWrite",
                    "battery",
                    "quota",
                  ],
            }))
          }
        >
          切换常驻组件
        </button>
        <button onClick={() => setMic((v) => !v)}>切换麦克风</button>
        <button
          onClick={() => {
            failMediaRead = !failMediaRead;
          }}
        >
          模拟读取故障
        </button>
        <button
          onClick={() => {
            failMediaControl = !failMediaControl;
          }}
        >
          模拟控制故障
        </button>
        <button
          onClick={() => {
            outputVolume = outputVolume === 45 ? 70 : 45;
          }}
        >
          模拟音量变化
        </button>
        <button
          onClick={() => {
            outputMuted = !outputMuted;
          }}
        >
          模拟静音
        </button>
        <button
          onClick={() => {
            outputDevice =
              outputDevice.id === "speaker"
                ? { id: "headphones", name: "模拟耳机" }
                : { id: "speaker", name: "模拟扬声器" };
          }}
        >
          模拟输出切换
        </button>
        <button
          onClick={() => {
            if (track) track.playing = !track.playing;
          }}
        >
          模拟播放暂停
        </button>
        <button onClick={() => setAttached((v) => (v ? null : "top"))}>
          切换贴边
        </button>
        <button
          onClick={() => {
            track = null;
          }}
        >
          无媒体会话
        </button>
      </div>
      <p className="fixture-label">
        开发验收 · 模拟 Windows 数据 · 无真实音频或系统控制。歌词可导入同目录
        sample.lrc。
      </p>
      {settingsMode ? (
        <IslandSettings onNavigate={() => {}} />
      ) : (
        <main>
          <Island
            preferences={preferences}
            attachment={attached}
            snapshot={currentSnapshot}
            onPreferencesChange={setPreferences}
            onOpenMain={() => {}}
          />
        </main>
      )}
    </>
  );
}
const fixtureRoot =
  import.meta.hot?.data.root ?? createRoot(document.getElementById("root"));
if (import.meta.hot) import.meta.hot.data.root = fixtureRoot;
fixtureRoot.render(<Fixture />);
