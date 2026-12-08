import { useState } from "react";
import { X } from "lucide-react";
import { mergeNumericParams } from "../paramsStorage";
import type { VisualizerScene } from "../types";

export default function ParamConsole({
  scene,
  preset,
  hasCustomDefault,
  values,
  baseline,
  onChangeParam,
  onSelectPreset,
  onSaveAsDefault,
  onResetPreset,
  onImportValues,
  onClose,
}: {
  scene: VisualizerScene<Record<string, number>>;
  preset: string;
  hasCustomDefault: boolean;
  values: Record<string, number>;
  baseline: Record<string, number>;
  onChangeParam: (key: string, value: number, rebuild?: string) => void;
  onSelectPreset: (name: string) => void;
  onSaveAsDefault: () => void;
  onResetPreset: () => void;
  onImportValues: (presetName: string | null, values: Record<string, number>) => void;
  onClose: () => void;
}) {
  const [jsonOpen, setJsonOpen] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);

  const groups = Array.from(new Set(scene.paramSchema.map((p) => p.group)));

  const handleExport = () => {
    const txt = JSON.stringify({ scene: scene.id, preset, values }, null, 2);
    setJsonOpen(true);
    setJsonText(txt);
    navigator.clipboard?.writeText(txt).catch(() => {});
  };

  const handleImport = () => {
    if (!jsonOpen || !jsonText.trim().startsWith("{")) {
      setJsonOpen(true);
      setJsonText("");
      return;
    }
    try {
      const parsed = JSON.parse(jsonText) as {
        preset?: string;
        values?: Record<string, unknown>;
      };
      const rawValues =
        parsed.values && typeof parsed.values === "object"
          ? parsed.values
          : (parsed as Record<string, unknown>);
      const next = mergeNumericParams(baseline, rawValues);
      onImportValues(
        parsed.preset && parsed.preset in scene.presets ? parsed.preset : null,
        next,
      );
      setJsonOpen(false);
    } catch (error) {
      setJsonText(`格式错误: ${String(error)}`);
    }
  };

  return (
    <aside
      className="vis-console"
      aria-label="可视化参数控制台"
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="vis-console-top">
        <div className="vis-console-title">
          <span>CONSOLE · {scene.name}</span>
          <button
            type="button"
            className="vis-icon-btn"
            onClick={onClose}
            aria-label="关闭控制台"
          >
            <X size={14} />
          </button>
        </div>

        <div className="vis-console-actions">
          {hasCustomDefault && (
            <button
              type="button"
              className={preset === "CUSTOM" ? "on" : undefined}
              onClick={() => onSelectPreset("CUSTOM")}
            >
              我的默认
            </button>
          )}
          {Object.entries(scene.presets).map(([key, item]) => (
            <button
              key={key}
              type="button"
              className={preset === key ? "on" : undefined}
              onClick={() => onSelectPreset(key)}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              onSaveAsDefault();
              setSavedNotice(true);
              setTimeout(() => setSavedNotice(false), 1500);
            }}
          >
            {savedNotice ? "已保存 ✓" : "保存为默认"}
          </button>
          <button type="button" onClick={onResetPreset}>
            重置当前预设
          </button>
          <button type="button" onClick={handleExport}>
            导出
          </button>
          <button type="button" onClick={handleImport}>
            导入
          </button>
        </div>

        {jsonOpen && (
          <textarea
            className="vis-console-json"
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder="粘贴导出的 JSON，再点击「导入」应用"
          />
        )}
      </div>

      <div className="vis-console-body">
        {groups.map((group, gi) => (
          <details key={group} open={gi < 2}>
            <summary>{group}</summary>
            {scene.paramSchema
              .filter((p) => p.group === group)
              .map((p) => {
                const v = values[p.key] ?? baseline[p.key] ?? p.min;
                const changed = Math.abs(v - (baseline[p.key] ?? v)) > 1e-6;
                return (
                  <div
                    key={p.key}
                    className={`vis-param-row${changed ? " chg" : ""}`}
                  >
                    <label title={p.label}>{p.label}</label>
                    <input
                      type="range"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={v}
                      onChange={(e) => {
                        const next = parseFloat(e.target.value);
                        if (!Number.isNaN(next)) {
                          onChangeParam(p.key, next, p.rebuild);
                        }
                      }}
                    />
                    <input
                      type="number"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={v}
                      onChange={(e) => {
                        const next = parseFloat(e.target.value);
                        if (!Number.isNaN(next)) {
                          onChangeParam(p.key, next, p.rebuild);
                        }
                      }}
                    />
                  </div>
                );
              })}
          </details>
        ))}
      </div>

      <div className="vis-console-hint">
        C 键开关控制台 · F 键全屏 · H 键隐藏歌曲浮层
      </div>
    </aside>
  );
}
