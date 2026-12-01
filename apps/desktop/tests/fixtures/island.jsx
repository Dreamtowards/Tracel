import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/island/island.css";
// Development-only fake IPC. This HTML is not a production build entry.
window.isTauri = true;
const cover = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#115d7b"/><stop offset="1" stop-color="#efbba3"/></linearGradient></defs><path fill="url(#g)" d="M0 0h200v200H0z"/><circle cx="100" cy="100" r="60" fill="#ffffff20"/><text x="100" y="114" text-anchor="middle" font-size="45" fill="white">♫</text></svg>',
);
let track = {
  key: "fixture-song-1",
  source: "Tracel 模拟播放器",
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
let captured = Date.now();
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
    volumePercent: 45,
    muted: false,
  };
};
window.__TAURI_INTERNALS__ = {
  invoke: async (command, args) => {
    if (command === "media_now_playing") return snapshot();
    if (command === "output_spectrum")
      return {
        capturedAtMs: Date.now(),
        bands: null,
        error: "开发页没有真实输出频谱",
      };
    if (command === "media_control" && track) {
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
function Fixture() {
  const [preferences, setPreferences] = useState({
    ...defaultPreferences,
    glass: true,
  });
  const [mic, setMic] = useState(true);
  const [attached, setAttached] = useState(null);
  return (
    <>
      <style>{`body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 30% 30%,#a9c2bd,transparent 50%),linear-gradient(140deg,#203041,#bba99d);font:14px system-ui;color:white}.fixture-toolbar{display:flex;flex-wrap:wrap;gap:8px;padding:20px}.fixture-toolbar button{padding:7px 12px;border-radius:8px;border:0;background:#ffffffcc;color:#151a23}main{display:flex;justify-content:center;align-items:flex-start;padding:30px 16px;min-height:500px}.fixture-label{padding:0 20px;color:#fff;font-size:12px}`}</style>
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
                  ],
            }))
          }
        >
          切换常驻组件
        </button>
        <button onClick={() => setMic((v) => !v)}>切换麦克风</button>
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
      <main>
        <Island
          preferences={preferences}
          attachment={attached}
          snapshot={{
            collection: { settings: { enabled: false }, latest: null },
            quota: {},
            microphone: {
              available: true,
              apps: mic ? ["OBS Studio", "VoiceRecorder.exe"] : [],
            },
          }}
          onOpenMain={() => {}}
        />
      </main>
    </>
  );
}
createRoot(document.getElementById("root")).render(<Fixture />);
