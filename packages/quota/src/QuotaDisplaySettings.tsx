import { Settings } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@tracel/timeline/desktop/components/ui/Popover";
import { Switch } from "@tracel/timeline/desktop/components/ui/Switch";
import type { QuotaEstimateCount, QuotaInterpolation } from "./display";

export type QuotaDisplayToggle = {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
};

const interpolationChoices = [
  { value: "step", label: "阶梯" },
  { value: "linear", label: "线性" },
  { value: "smooth", label: "平滑" },
] as const;

const estimateChoices = [
  { value: 0, label: "关闭" },
  { value: 1, label: "最多 1 条" },
  { value: 6, label: "按周余额" },
] as const;

const fillChoices = [
  { value: "horizontal", label: "横向" },
  { value: "vertical", label: "竖向" },
] as const;

function ToggleRow({ label, checked, onChange, disabled }: QuotaDisplayToggle) {
  return <label className="quota-settings-row">
    <span>{label}</span>
    <Switch aria-label={label} checked={checked} onCheckedChange={onChange} disabled={disabled} />
  </label>;
}

function ChoiceRow<T extends string | number>({ label, options, value, onChange, disabled }: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return <div className="quota-settings-row">
    <span>{label}</span>
    <div className="quota-settings-segmented" role="group" aria-label={label}>
      {options.map((option) => <button
        key={option.value}
        type="button"
        aria-pressed={value === option.value}
        disabled={disabled}
        onClick={() => onChange(option.value)}
      >{option.label}</button>)}
    </div>
  </div>;
}

export function QuotaDisplaySettings({
  connectGaps, onConnectGapsChange, interpolation, onInterpolationChange,
  toggles, showFuture, estimateCount, onEstimateCountChange, fillDirection, onFillDirectionChange,
}: {
  connectGaps: boolean;
  onConnectGapsChange: (value: boolean) => void;
  interpolation: QuotaInterpolation;
  onInterpolationChange: (value: QuotaInterpolation) => void;
  toggles: readonly QuotaDisplayToggle[];
  showFuture: boolean;
  estimateCount: QuotaEstimateCount;
  onEstimateCountChange: (value: QuotaEstimateCount) => void;
  fillDirection: "horizontal" | "vertical";
  onFillDirectionChange: (value: "horizontal" | "vertical") => void;
}) {
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" className="tx-icon-button quota-settings-trigger" aria-label="显示设置" title="显示设置">
        <Settings size={15} aria-hidden="true" />
      </button>
    </PopoverTrigger>
    <PopoverContent className="quota-settings-popover" align="end" aria-label="额度显示设置">
      <div className="quota-settings-section">
        <ToggleRow label="自动连接缺采区间" checked={connectGaps} onChange={onConnectGapsChange} />
        <p className="quota-settings-help">用相邻读数补齐图表空缺，估算线段会显示得稍暗。</p>
        <ChoiceRow label="曲线方式" options={interpolationChoices} value={interpolation} onChange={onInterpolationChange} />
      </div>
      <div className="quota-settings-section">
        {toggles.map((toggle) => <ToggleRow key={toggle.label} {...toggle} />)}
        <ChoiceRow label="五小时重置推估" options={estimateChoices} value={estimateCount}
          onChange={onEstimateCountChange} disabled={!showFuture} />
        <ChoiceRow label="余额背景方向" options={fillChoices} value={fillDirection} onChange={onFillDirectionChange} />
      </div>
    </PopoverContent>
  </Popover>;
}
