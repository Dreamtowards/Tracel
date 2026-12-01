import { useEffect, useState } from "react";
import { Battery, BatteryCharging, Gauge, Plug } from "lucide-react";
import {
  batteryStatus,
  percent,
  quotaSummary,
  type IslandSnapshot,
} from "./model";
import { appendTrend, trendPath, type TrendPoint } from "./trends";
export function useSystemHistory(snapshot: IslandSnapshot | null) {
  const [points, setPoints] = useState<TrendPoint[]>([]);
  useEffect(
    () => setPoints((old) => appendTrend(old, snapshot, Date.now())),
    [snapshot],
  );
  return points;
}
export function SystemTrends({
  points,
  now,
}: {
  points: TrendPoint[];
  now: number;
}) {
  const measured = points.some((p) => p.cpu !== null || p.memory !== null);
  return (
    <section className="island-trends" aria-label="最近两分钟系统占用">
      <div>
        <span>
          <i className="cpu" />
          CPU <i className="ram" />
          RAM
        </span>
        <small>最近 2 分钟 · 0–100%</small>
      </div>
      {measured ? (
        <svg
          viewBox="0 0 240 42"
          preserveAspectRatio="none"
          role="img"
          aria-label="CPU 和内存占用曲线，断线表示缺少采样"
        >
          <path d="M0 4H240 M0 21H240 M0 38H240" className="grid" />
          <path d={trendPath(points, "cpu", now)} className="cpu" />
          <path d={trendPath(points, "memory", now)} className="ram" />
        </svg>
      ) : (
        <p>等待系统采样</p>
      )}
    </section>
  );
}
export function LiveSummary({
  snapshot,
  onQuota,
  onSources,
}: {
  snapshot: IslandSnapshot | null;
  onQuota: () => void;
  onSources: () => void;
}) {
  const battery = batteryStatus(snapshot, Date.now()),
    quota = quotaSummary(snapshot?.quota, Date.now());
  const Icon = battery?.charging
    ? BatteryCharging
    : battery?.present === false
      ? Plug
      : Battery;
  const batteryLabel = !battery
    ? "未知"
    : battery.present === false
      ? "无电池"
      : percent(battery.percent);
  const state = !battery
    ? "未采集电量"
    : battery.charging
      ? "正在充电"
      : battery.pluggedIn === true
        ? "已接电源"
        : battery.pluggedIn === false
          ? "使用电池"
          : "电源状态未知";
  return (
    <div className="island-live-summary">
      <button onClick={onSources} title="查看电量数据源">
        <span>
          <Icon size={14} />
          电量
        </span>
        <strong>{batteryLabel}</strong>
        <small>{state}</small>
      </button>
      <button
        onClick={onQuota}
        title={quota ? `${quota.provider} · ${quota.name}` : "查看额度"}
      >
        <span>
          <Gauge size={14} />
          Quota 已用{quota?.stale ? " · 上次" : ""}
        </span>
        <strong>{quota ? percent(100 - quota.remaining) : "—"}</strong>
        <small>
          {quota ? `${quota.provider} · ${quota.name}` : "暂无额度读数"}
        </small>
      </button>
    </div>
  );
}
