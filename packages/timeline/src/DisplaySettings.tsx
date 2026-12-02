import { useId } from "react";
import { useI18n } from "./i18n";
import { RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { Slider } from "./desktop/components/ui/Slider";

export type TimelineAppearance = {
  padding: number;
  backgroundHeight: number;
  contextOpacity: number;
  durationLabels: boolean;
  currentTime: boolean;
};
export const defaultAppearance: TimelineAppearance = {
  padding: 3,
  backgroundHeight: 16,
  contextOpacity: 72,
  durationLabels: true,
  currentTime: true,
};

export function DisplaySettings({
  value,
  categoryColors,
  onCategoryColors,
  onChange,
  onClose,
}: {
  value: TimelineAppearance;
  categoryColors?: boolean;
  onCategoryColors?: (value: boolean) => void;
  onChange: (value: TimelineAppearance) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const baseId = useId();
  return (
    <section
      className="tx-display-settings"
      aria-label={t("Timeline display settings")}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <header>
        <span>
          <SlidersHorizontal size={15} /> {" "}{t("Timeline appearance")}</span>
        <button
          className="tx-icon-button"
          aria-label={t("Close display settings")}
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </header>
      <p>{t("Less space. More context. Changes apply immediately.")}</p>
      <div className="tx-setting-slider">
        <div className="tx-setting-slider-head">
          <label id={`${baseId}-padding`}>{t("Lane vertical padding")}</label>
          <output>{value.padding} px</output>
        </div>
        <Slider
          aria-labelledby={`${baseId}-padding`}
          min={0}
          max={12}
          step={1}
          value={[value.padding]}
          onValueChange={([padding]) => onChange({ ...value, padding })}
        />
        <small>{t("Applied above and below each lane’s content.")}</small>
      </div>
      <div className="tx-setting-slider">
        <div className="tx-setting-slider-head">
          <label id={`${baseId}-row-height`}>{t("App row height")}</label>
          <output>{value.backgroundHeight} px</output>
        </div>
        <Slider
          aria-labelledby={`${baseId}-row-height`}
          min={14}
          max={32}
          step={2}
          value={[value.backgroundHeight]}
          onValueChange={([backgroundHeight]) =>
            onChange({ ...value, backgroundHeight })
          }
        />
      </div>
      <div className="tx-setting-slider">
        <div className="tx-setting-slider-head">
          <label id={`${baseId}-context-opacity`}>{t("Context brightness")}</label>
          <output>{value.contextOpacity}%</output>
        </div>
        <Slider
          aria-labelledby={`${baseId}-context-opacity`}
          min={35}
          max={100}
          step={1}
          value={[value.contextOpacity]}
          onValueChange={([contextOpacity]) =>
            onChange({ ...value, contextOpacity })
          }
        />
      </div>
      <label className="tx-setting-check">
        <span>
          {t("Show duration in app lanes")}<small>{t("When there is enough horizontal space.")}</small>
        </span>
        <input
          type="checkbox"
          checked={value.durationLabels}
          onChange={(e) =>
            onChange({ ...value, durationLabels: e.target.checked })
          }
        />
      </label>
      <label className="tx-setting-check">
        <span>{t("Show current time")}</span>
        <input type="checkbox" checked={value.currentTime} onChange={(e) => onChange({ ...value, currentTime: e.target.checked })} />
      </label>
      {categoryColors !== undefined && <label className="tx-setting-check">
        <span>{t("Color apps by category")}</span>
        <input type="checkbox" checked={categoryColors} onChange={event => onCategoryColors?.(event.target.checked)} />
      </label>}
      <footer>
        <button
          className="tx-text-button"
          onClick={() => { onChange(defaultAppearance); onCategoryColors?.(true); }}
        >
          <RotateCcw size={12} /> {" "}{t("Reset defaults")}</button>
        <span>{t("Session preferences")}</span>
      </footer>
    </section>
  );
}
