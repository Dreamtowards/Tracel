import type { OverviewMarker } from "@tracel/timeline/core";
import { clampRange, followRange, sampleEnd, type Capture, type MetricKey, type MetricSample, type Range } from "@tracel/timeline/model";
import {quotaKey, type QuotaDataset, type QuotaSample, type QuotaTrack} from "./model";
export type QuotaInterpolation="step"|"linear"|"smooth";
export type QuotaEstimateCount = 0 | 1 | 6;

const dayMs = 86_400_000;
const fiveHours = 5 * 3600;
// Codex planning estimate. The provider reports remaining percentages, not a window-to-week ratio.
const codexWindowsPerWeek = 6;
const previousResetLabel = "上次报告的自动重置时间";

export function quotaPreviousResets(dataset: QuotaDataset) {
  const accounts = new Map(dataset.accounts.map(account => [account.id, account]));
  const previous = new Map<string, NonNullable<QuotaTrack["lastKnownReset"]>>();
  for (const track of dataset.tracks) {
    const reset = track.lastKnownReset;
    const account = accounts.get(track.accountId);
    if (reset && account && (reset.sampledAt !== account.lastSuccessfulAtMs || (account.lastFailedAtMs ?? -Infinity) >= reset.sampledAt)) {
      previous.set(track.id, reset);
    }
  }
  return previous;
}

function isWeeklyQuotaTrack(track: QuotaTrack) {
  return track.periodLabel === "每周" || track.periodLabel === "7 天" || track.cycleMs === 7 * dayMs;
}

function antigravityWindowsPerWeek(group: string) {
  // Approximate full windows observed on paid accounts, December 2026: https://wokey.ai/antigravity-limits
  if (/^gemini(?:\s+models)?$/i.test(group)) return 4;
  if (/^claude(?:\s+(?:and|&|\/)\s+gpt)?(?:\s+models)?$|^(?:third[- ]party|partner)\s+models$/i.test(group)) return 2;
}

function weeklyForecast(tracks: QuotaTrack[], short: QuotaTrack, provider: string) {
  if (provider === "codex" && short.id.endsWith(":300")) {
    return { key: quotaKey(short.id.replace(/:300$/, ":10080")), windowsPerWeek: codexWindowsPerWeek };
  }
  if (provider !== "antigravity" || !short.quotaGroup) return;
  const windowsPerWeek = antigravityWindowsPerWeek(short.quotaGroup);
  if (windowsPerWeek === undefined) return;
  const weekly = tracks.filter(track => track.accountId === short.accountId && track.quotaGroup === short.quotaGroup && isWeeklyQuotaTrack(track));
  if (weekly.length === 1) return { key: quotaKey(weekly[0].id), windowsPerWeek };
}

/** Keep manually browsed ranges available when a new sample moves an archive or forecast boundary. */
export function quotaNavigationBounds(bounds: Range, future: boolean, view?: Range, overview?: Range): Range {
  const start = Math.min(bounds.start, view?.start ?? bounds.start, overview?.start ?? bounds.start);
  const end = future ? Math.max(bounds.end, view?.end ?? bounds.end, overview?.end ?? bounds.end) : bounds.end;
  return start === bounds.start && end === bounds.end ? bounds : { start, end };
}

export function quotaViewport(view: Range, bounds: Range, now: number, following: boolean, future: boolean): Range {
  if (!following) return clampRange(view, bounds);
  const futurePadding = future ? Math.min(dayMs / 1000, (view.end - view.start) * .3) : 0;
  return followRange(view, now + futurePadding, bounds);
}
export function quotaOverviewMarkers(dataset: QuotaDataset, display: Capture, metric: MetricKey): OverviewMarker[] {
  const tracksByMetric = new Map(dataset.tracks.map(track => [quotaKey(track.id), track]));
  const markers = new Map<string, OverviewMarker>();
  const now = display.metricEnd ?? (dataset.endMs - Date.parse(display.epoch)) / 1000;
  for (const marker of display.metricMarkers ?? []) {
    if (marker.icon === "card" && marker.key === metric) markers.set(marker.id, marker);
    if (marker.icon !== "rotate" || marker.kind !== "projected" || marker.time < now) continue;
    const track = tracksByMetric.get(marker.key);
    const monthly = track?.periodLabel === "每月" || track?.periodLabel === "30 天" || track?.cycleMs === 30 * dayMs;
    const weekly = track && isWeeklyQuotaTrack(track);
    if (!monthly && !weekly) continue;
    const previous = marker.label === previousResetLabel;
    const id = `overview-reset:${monthly ? "month" : "week"}:${marker.time}`;
    if (previous && markers.has(id)) continue;
    markers.set(id, { id, time: marker.time, label: previous ? previousResetLabel : monthly ? "每月自动重置" : "每周自动重置",
      color: monthly ? "#b1b8f4" : "#a1d0c5", dashArray: monthly ? null : "4 3" });
  }
  return [...markers.values()];
}

/** A view projection only: real capture, statistics and database records stay untouched. */
export function quotaDisplayCapture(dataset: QuotaDataset, capture: Capture, future: boolean, connect: boolean, method:QuotaInterpolation="linear"): Capture {
  return quotaDisplayFrame(dataset, capture, future, quotaDisplayMetrics(dataset, capture, connect, method), 6);
}

export function quotaDisplayFrame(dataset: QuotaDataset, capture: Capture, future: boolean,
  plot: Pick<Capture, "metrics" | "maxSampleSpan">, estimateCount: QuotaEstimateCount): Capture {
  const epoch=Date.parse(capture.epoch), now=capture.bounds.end;
  const nowMs = epoch + now * 1000;
  const previousResets = quotaPreviousResets(dataset);
  const previousKeys = new Set(Array.from(previousResets.keys(), quotaKey));
  const markers=(capture.metricMarkers??[]).filter(m=>
    (m.kind==="failure" && m.time<=now) ||
    (m.kind==="projected" && (future || m.time<=now) && !previousKeys.has(m.key))
  );
  if (future && estimateCount > 0) {
    const tracksByKey = new Map(dataset.tracks.map(track => [quotaKey(track.id), track]));
    const anchors = new Map<MetricKey, (typeof markers)[number]>();
    for (const marker of markers) {
      const track = tracksByKey.get(marker.key);
      if (marker.icon !== "rotate" || marker.time < now || !track ||
        (track.cycleMs !== fiveHours * 1000 && track.periodLabel !== "5 小时")) continue;
      const earlier = anchors.get(marker.key);
      if (!earlier || marker.time < earlier.time) anchors.set(marker.key, marker);
    }
    for (const anchor of anchors.values()) {
      const track = tracksByKey.get(anchor.key)!;
      const account = dataset.accounts.find(item => item.id === track.accountId);
      if (!account) continue;
      const forecast = weeklyForecast(dataset.tracks, track, account.provider);
      if (!forecast) continue;
      const reading = tracksByKey.get(forecast.key)?.lastReading;
      if (!reading || reading.at !== account.lastSuccessfulAtMs || reading.at !== track.lastReading?.at ||
        !Number.isFinite(reading.remaining)) continue;
      const weeklyReset = markers.find(item => item.key === forecast.key && item.icon === "rotate" && item.time > now);
      if (!weeklyReset) continue;
      const count = Math.ceil(forecast.windowsPerWeek * Math.max(0, Math.min(100, reading.remaining)) / 100);
      const visibleCount = estimateCount === 1 ? Math.min(count, 1) : count;
      for (let step = 1; step <= visibleCount; step++) {
        const time = anchor.time + step * fiveHours;
        if (time >= weeklyReset.time) break;
        const exhaustion = step === count ? " · 满载时预计可在这个窗口结束前用完周额度" : "";
        markers.push({ id: `estimate:${anchor.id}:${step}`, key: anchor.key, time, kind: "estimated",
          label: `五小时推估 ${step}/${count} · 周额度剩余 ${Number(reading.remaining.toFixed(1))}% · 按每周约 ${forecast.windowsPerWeek} 个满载窗口估算 · 已知重置后 ${step * 5} 小时${exhaustion}` });
      }
    }
  }
  if (future) for (const [trackId, reset] of previousResets) {
    if (reset.at <= nowMs) continue;
    markers.push({ id: `previous-reset:${trackId}`, key: quotaKey(trackId), time: (reset.at - epoch) / 1000,
      kind: "projected", icon: "rotate", label: previousResetLabel });
  }
  if(future) for(const account of dataset.accounts){
    const expiries=account.resetExpiriesMs ?? (account.resetExpiresAtMs === undefined?[]:[account.resetExpiresAtMs]);
    const counts=new Map<number,number>();
    for(const at of expiries) if(at>nowMs) counts.set(at,(counts.get(at)??0)+1);
    for(const track of dataset.tracks.filter(t=>t.accountId===account.id)) for(const [at,count] of counts)
      markers.push({id:`expiry:${track.id}:${at}`,key:quotaKey(track.id),time:(at-epoch)/1000,kind:"projected",icon:"card",label:`重置卡到期${count>1?` ×${count}`:""}`});
  }
  const last=markers.reduce((end,m)=>Math.max(end,m.time),now);
  const bounds={...capture.bounds,end:future?Math.max(now+86400,last+3600):now};
  return {...capture,...plot,bounds,metricEnd:now,metricMarkers:markers};
}

/** Build curves once for the recorded samples. The frame clips their visible end as the clock advances. */
export function quotaDisplayMetrics(dataset: QuotaDataset, capture: Capture, connect: boolean, method:QuotaInterpolation): Pick<Capture, "metrics" | "maxSampleSpan"> {
  const maxSpan = (samples: MetricSample[]) => samples.reduce((max, sample) => Math.max(max,
    sampleEnd(sample, capture.samplePeriod) - sample.time), capture.maxSampleSpan ?? capture.samplePeriod);
  if (!connect && method === "step") return {
    metrics: capture.metrics,
    maxSampleSpan: maxSpan(capture.metrics),
  };

  const epoch = Date.parse(capture.epoch);
  const metrics: MetricSample[] = [];
  for (const track of dataset.tracks) {
    const key = quotaKey(track.id);
    const unverified = track.accountId.endsWith(":cli-local-unverified");
    const resets = dataset.resets.filter((reset) => reset.trackId === track.id).sort((a, b) => a.at - b.at);
    let resetIndex = 0;
    let preceding: QuotaSample | undefined;

    const add = (from: number, to: number, value: number, gapEstimate = false, target?: number) => {
      if (to <= from) return;
      const time = (from - epoch) / 1000;
      const end = (to - epoch) / 1000;
      const interpolation = method !== "step" && target !== undefined
        ? { kind: method, endTime: end, endValues: { [key]: target } }
        : undefined;
      const estimated = gapEstimate || interpolation !== undefined;
      metrics.push({ time, end, values: { [key]: value }, estimated: estimated || undefined,
        gapEstimate: gapEstimate || undefined, interpolation,
        subject: { kind: "system", id: estimated ? "quota-interpolated" : "quota" } });
    };

    const append = (point: QuotaSample, next?: QuotaSample) => {
      const end = Math.min(point.endAt ?? point.at + dataset.samplePeriodSeconds * 1000, next?.at ?? Infinity);
      const value = point.values[track.id]!;
      if (!next) {
        add(point.at, end, value);
        return;
      }

      while (resetIndex < resets.length && resets[resetIndex].at <= point.at) resetIndex++;
      const reportedReset = point.resetAtByTrack?.[track.id];
      const reset = Math.min(
        reportedReset !== undefined && reportedReset > point.at ? reportedReset : Infinity,
        resets[resetIndex]?.at ?? Infinity,
      );
      const nextValue = next.values[track.id]!;
      const crossesReset = reset <= next.at;
      if (end >= next.at && !crossesReset && !unverified && nextValue <= value && method !== "step") {
        add(point.at, next.at, value, false, nextValue);
        return;
      }

      add(point.at, end, value);
      if (!connect || end >= next.at) return;
      if (crossesReset) {
        // Keep the reset as a jump instead of drawing a curve through it.
        const boundary = Math.max(end, reset);
        add(end, boundary, value, true);
        add(boundary, next.at, nextValue, true);
      } else {
        add(end, next.at, value, true, nextValue);
      }
    };

    for (const sample of dataset.samples) {
      if (sample.breakInterpolation?.includes(track.id) && preceding) {
        append(preceding);
        preceding = undefined;
      }
      const value = sample.values[track.id];
      if (value == null || !Number.isFinite(value)) continue;
      if (preceding) append(preceding, sample);
      preceding = sample;
    }
    if (preceding) append(preceding);
  }
  metrics.sort((a, b) => a.time - b.time);
  return { metrics, maxSampleSpan: maxSpan(metrics) };
}
