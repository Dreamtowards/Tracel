import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Maximize2,
  Minimize2,
  Music2,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Select } from "../../components/ui/Select";
import { useArtwork } from "../../island/useArtwork";
import { useLyrics } from "../../island/useLyrics";
import { useMedia } from "../../island/useMedia";
import { useVisualizerAudio } from "../audio/useVisualizerAudio";
import {
  loadActiveSceneId,
  loadUiPrefs,
  resolveSceneState,
  saveActiveSceneId,
  saveSceneCustomDefault,
  saveSceneState,
  saveUiPrefs,
} from "../paramsStorage";
import { getVisualizerScene, VISUALIZER_SCENES } from "../registry";
import type { SceneInstance, VisualizerMediaInfo } from "../types";
import MediaHud from "./MediaHud";
import ParamConsole from "./ParamConsole";
import SpectrumStrip from "./SpectrumStrip";
import "./visualizer.css";

export default function VisualizerPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [sceneId, setSceneId] = useState(() =>
    loadActiveSceneId(VISUALIZER_SCENES[0].id),
  );
  const scene = useMemo(() => getVisualizerScene(sceneId), [sceneId]);

  const initialState = useMemo(() => resolveSceneState(scene), [scene]);
  const [preset, setPreset] = useState(initialState.preset);
  const [values, setValues] = useState<Record<string, number>>(
    initialState.values,
  );
  const [customDefault, setCustomDefault] = useState<Record<
    string,
    number
  > | null>(initialState.customDefault);

  useEffect(() => {
    setPreset(initialState.preset);
    setValues(initialState.values);
    setCustomDefault(initialState.customDefault);
  }, [initialState]);

  const [uiPrefs, setUiPrefs] = useState(loadUiPrefs);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const audio = useVisualizerAudio(true);
  const media = useMedia(true);
  const track = media.snapshot?.track ?? null;
  const artwork = useArtwork(track?.artwork ?? undefined);
  const lyrics = useLyrics(track);

  const valuesRef = useRef(values);
  valuesRef.current = values;

  const mediaInfoRef = useRef<VisualizerMediaInfo>({
    title: "",
    artist: "",
    playing: false,
    accentRgb: null,
    trackKey: null,
  });
  mediaInfoRef.current = {
    title: track?.title ?? "",
    artist: track?.artist ?? "",
    playing: !!track?.playing,
    accentRgb: artwork.accent,
    trackKey: track?.key ?? null,
  };

  const instanceRef = useRef<SceneInstance<Record<string, number>> | null>(
    null,
  );
  const rebuildQueueRef = useRef(new Set<string>());
  const rebuildTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const updateUiPrefs = useCallback(
    (patch: Partial<typeof uiPrefs>) => {
      setUiPrefs((prev) => {
        const next = { ...prev, ...patch };
        saveUiPrefs(next);
        return next;
      });
    },
    [],
  );

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.matches("input,textarea,select,[contenteditable]")) {
        return;
      }
      if (e.key === "c" || e.key === "C") {
        setConsoleOpen((v) => !v);
      } else if (e.key === "f" || e.key === "F") {
        toggleFullscreen();
      } else if (e.key === "h" || e.key === "H") {
        updateUiPrefs({ showMediaHud: !uiPrefs.showMediaHud });
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [toggleFullscreen, uiPrefs.showMediaHud, updateUiPrefs]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = stageWrapRef.current;
    if (!canvas || !wrap) return;

    const readSize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      return { width: rect.width, height: rect.height, dpr };
    };

    const syncCanvasBacking = () => {
      const { width, height, dpr } = readSize();
      if (width < 20 || height < 20) return false;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      return true;
    };

    syncCanvasBacking();
    const instance = scene.create(
      { canvas, getSize: readSize },
      { ...valuesRef.current },
    );
    instanceRef.current = instance;

    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (syncCanvasBacking()) {
          const { width, height, dpr } = readSize();
          instance.resize(width, height, dpr);
        }
      }, 90);
    });
    observer.observe(wrap);

    let raf = 0;
    let last = performance.now();
    let totalTime = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (document.hidden) {
        last = now;
        return;
      }
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      totalTime += dt;
      const params = valuesRef.current;
      const signal = audio.engine.step(dt, params.audioSense ?? 1.5, now);
      instance.updateAndRender(dt, totalTime, signal, mediaInfoRef.current, params);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(resizeTimer);
      clearTimeout(rebuildTimerRef.current);
      rebuildQueueRef.current.clear();
      observer.disconnect();
      instance.dispose();
      instanceRef.current = null;
    };
  }, [scene, audio.engine]);

  const scheduleRebuild = useCallback((hint?: string) => {
    if (!hint) return;
    rebuildQueueRef.current.add(hint);
    clearTimeout(rebuildTimerRef.current);
    rebuildTimerRef.current = setTimeout(() => {
      const queue = new Set(rebuildQueueRef.current);
      rebuildQueueRef.current.clear();
      instanceRef.current?.onParamChange?.(queue, valuesRef.current);
    }, 180);
  }, []);

  const handleChangeParam = (key: string, value: number, rebuild?: string) => {
    setValues((prev) => {
      const next = { ...prev, [key]: value };
      saveSceneState(scene.id, preset, next);
      return next;
    });
    scheduleRebuild(rebuild);
  };

  const baseline =
    preset === "CUSTOM" && customDefault
      ? customDefault
      : scene.presets[preset]?.values ?? scene.presets[scene.defaultPreset].values;

  const applyPresetValues = (
    nextPreset: string,
    nextValues: Record<string, number>,
  ) => {
    setPreset(nextPreset);
    setValues(nextValues);
    valuesRef.current = nextValues;
    saveSceneState(scene.id, nextPreset, nextValues);
    instanceRef.current?.onParamChange?.(
      new Set(["resize", "web", "slots", "flyers"]),
      nextValues,
    );
  };

  const statusText =
    audio.mode === "demo"
      ? "演示节拍"
      : audio.error
        ? "音频不可用"
        : audio.audible
          ? "系统音频实时"
          : "系统静音待机";

  const sceneOptions = useMemo(
    () => VISUALIZER_SCENES.map((item) => ({ value: item.id, label: item.name })),
    [],
  );

  const sourceOptions = useMemo(
    () =>
      audio.nativeAvailable
        ? [
            { value: "system", label: "系统输出 (WASAPI)" },
            { value: "demo", label: "演示节拍" },
          ]
        : [{ value: "demo", label: "演示节拍" }],
    [audio.nativeAvailable],
  );

  return (
    <div ref={rootRef} className="local-visualizer-page">
      <header className="vis-topbar" data-tauri-drag-region>
        <div className="vis-title-group" data-tauri-drag-region>
          <span className="vis-badge" title={audio.error || statusText}>
            <i
              className={`vis-dot ${
                audio.mode === "demo"
                  ? "demo"
                  : audio.audible
                    ? "live"
                    : ""
              }`}
            />
            <span>{statusText}</span>
          </span>
        </div>

        <div className="vis-controls">
          <Select
            id="vis-scene-select"
            label="可视化效果"
            value={scene.id}
            onValueChange={(nextId) => {
              setSceneId(nextId);
              saveActiveSceneId(nextId);
            }}
            options={sceneOptions}
            portalContainer={rootRef.current}
          />

          <Select
            id="vis-source-select"
            label="音频输入源"
            value={audio.mode}
            onValueChange={(next) =>
              audio.setMode(next as "system" | "demo")
            }
            options={sourceOptions}
            portalContainer={rootRef.current}
          />

          <Button
            variant="secondary"
            className={`vis-tool-btn${uiPrefs.showMediaHud ? " is-active" : ""}`}
            aria-pressed={uiPrefs.showMediaHud}
            onClick={() =>
              updateUiPrefs({ showMediaHud: !uiPrefs.showMediaHud })
            }
            title="显示/隐藏正在播放信息与歌词 (H)"
          >
            <Music2 size={14} />
            <span>曲目</span>
          </Button>

          <Button
            variant="secondary"
            className={`vis-tool-btn${uiPrefs.showSpectrumBar ? " is-active" : ""}`}
            aria-pressed={uiPrefs.showSpectrumBar}
            onClick={() =>
              updateUiPrefs({ showSpectrumBar: !uiPrefs.showSpectrumBar })
            }
            title="显示/隐藏底部实时频谱条"
          >
            <Activity size={14} />
            <span>频谱条</span>
          </Button>

          <Button
            variant="secondary"
            className={`vis-tool-btn${consoleOpen ? " is-active" : ""}`}
            aria-pressed={consoleOpen}
            onClick={() => setConsoleOpen((v) => !v)}
            title="参数控制台 (C)"
          >
            <SlidersHorizontal size={14} />
            <span>调参</span>
          </Button>

          <Button
            variant="secondary"
            className="vis-tool-icon"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "退出全屏" : "全屏"}
            title="全屏 (F)"
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </Button>
        </div>
      </header>

      <div ref={stageWrapRef} className="vis-stage-wrap">
        <canvas ref={canvasRef} className="vis-canvas" />

        {uiPrefs.showMediaHud && (
          <MediaHud media={media} artwork={artwork} lyrics={lyrics} />
        )}

        {consoleOpen && (
          <ParamConsole
            scene={scene}
            preset={preset}
            hasCustomDefault={!!customDefault}
            values={values}
            baseline={baseline}
            onChangeParam={handleChangeParam}
            onSelectPreset={(name) => {
              const src =
                name === "CUSTOM" && customDefault
                  ? customDefault
                  : scene.presets[name]?.values;
              if (src) applyPresetValues(name, { ...src });
            }}
            onSaveAsDefault={() => {
              const saved = { ...values };
              setCustomDefault(saved);
              saveSceneCustomDefault(scene.id, saved);
              setPreset("CUSTOM");
              saveSceneState(scene.id, "CUSTOM", saved);
            }}
            onResetPreset={() => {
              applyPresetValues(preset, { ...baseline });
            }}
            onImportValues={(targetPreset, imported) => {
              applyPresetValues(targetPreset ?? preset, imported);
            }}
            onClose={() => setConsoleOpen(false)}
          />
        )}
      </div>

      {uiPrefs.showSpectrumBar && (
        <SpectrumStrip
          engine={audio.engine}
          mode={audio.mode}
          audible={audio.audible}
        />
      )}
    </div>
  );
}
