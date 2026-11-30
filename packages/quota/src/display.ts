import type { OverviewMarker } from "@tracel/timeline";
import type { Capture, MetricKey, MetricSample } from "@tracel/timeline/model";
import {quotaKey, type QuotaDataset} from "./model";
export type QuotaInterpolation="step"|"linear"|"smooth";

const dayMs = 86_400_000;
export function quotaOverviewMarkers(dataset: QuotaDataset, display: Capture, metric: MetricKey): OverviewMarker[] {
  const tracksByMetric = new Map(dataset.tracks.map(track => [quotaKey(track.id), track]));
  const markers = new Map<string, OverviewMarker>();
  const now = (dataset.endMs - Date.parse(display.epoch)) / 1000;
  for (const marker of display.metricMarkers ?? []) {
    if (marker.icon === "card" && marker.key === metric) markers.set(marker.id, marker);
    if (marker.icon !== "rotate" || marker.kind !== "projected" || marker.time < now) continue;
    const track = tracksByMetric.get(marker.key);
    const monthly = track?.periodLabel === "每月" || track?.periodLabel === "30 天" || track?.cycleMs === 30 * dayMs;
    const weekly = track?.periodLabel === "每周" || track?.periodLabel === "7 天" || track?.cycleMs === 7 * dayMs;
    if (!monthly && !weekly) continue;
    const id = `overview-reset:${monthly ? "month" : "week"}:${marker.time}`;
    markers.set(id, { id, time: marker.time, label: monthly ? "每月自动重置" : "每周自动重置",
      color: monthly ? "#b1b8f4" : "#a1d0c5", dashArray: monthly ? null : "4 3" });
  }
  return [...markers.values()];
}

/** A view projection only: real capture, statistics and database records stay untouched. */
export function quotaDisplayCapture(dataset: QuotaDataset, capture: Capture, future: boolean, connect: boolean, method:QuotaInterpolation="linear"): Capture {
  const epoch=Date.parse(capture.epoch), now=capture.bounds.end;
  const markers=(capture.metricMarkers??[]).filter(m=>m.kind!=="confirmed" && (future || m.time<=now));
  if(future) for(const account of dataset.accounts){
    const expiries=account.resetExpiriesMs ?? (account.resetExpiresAtMs === undefined?[]:[account.resetExpiresAtMs]);
    const counts=new Map<number,number>();
    for(const at of expiries) if(at>dataset.endMs) counts.set(at,(counts.get(at)??0)+1);
    for(const track of dataset.tracks.filter(t=>t.accountId===account.id)) for(const [at,count] of counts)
      markers.push({id:`expiry:${track.id}:${at}`,key:quotaKey(track.id),time:(at-epoch)/1000,kind:"projected",icon:"card",label:`重置卡到期${count>1?` ×${count}`:""}`});
  }
  const last=markers.reduce((end,m)=>Math.max(end,m.time),now);
  const bounds={...capture.bounds,end:future?Math.max(now+86400,last+3600):now};
  // The latest real sample may have a five-minute support cap; never paint it after now.
  const measured=capture.metrics.map(s=>({...s,end:Math.min(now,s.end??s.time+capture.samplePeriod)}));
  let metrics=measured;
  if(connect || method!=="step") {
    metrics=[];
    for(const track of dataset.tracks){
      const key=quotaKey(track.id);
      let preceding:QuotaDataset["samples"][number]|undefined;
      const append=(point:QuotaDataset["samples"][number],next?:QuotaDataset["samples"][number])=>{
        const start=(point.at-epoch)/1000;
        const end=Math.min(now,((point.endAt??point.at+dataset.samplePeriodSeconds*1000)-epoch)/1000,next?(next.at-epoch)/1000:Infinity);
        const value=point.values[track.id]!;
        const gap=next!==undefined && next.at>epoch+end*1000;
        const canJoin=next && !track.accountId.endsWith(":cli-local-unverified") && next.values[track.id]!<=value
          && !dataset.resets.some(r=>r.trackId===track.id && r.at>point.at && r.at<=next.at);
        if(canJoin && method!=="step" && (!gap||connect)){
          const until=Math.min(now,(next.at-epoch)/1000);
          if(until>start) metrics.push({time:start,end:until,estimated:true,subject:{kind:"system",id:"quota-interpolated"},values:{[key]:value},
            interpolation:{kind:method,endTime:(next.at-epoch)/1000,endValues:{[key]:next.values[track.id]!}}});
        }else{
          if(end>start) metrics.push({time:start,end,subject:{kind:"system",id:"quota"},values:{[key]:value}});
          if(canJoin && connect && gap && next.at<=dataset.endMs) metrics.push({time:end,end:(next.at-epoch)/1000,estimated:true,
            subject:{kind:"system",id:"quota-interpolated"},values:{[key]:value}});
        }
      };
      for(const sample of dataset.samples){
        if(sample.breakInterpolation?.includes(track.id)){if(preceding)append(preceding);preceding=undefined;}
        const value=sample.values[track.id];
        if(value===null || value===undefined || !Number.isFinite(value)) continue;
        if(preceding)append(preceding,sample);
        preceding=sample;
      }
      if(preceding)append(preceding);
    }
    metrics.sort((a,b)=>a.time-b.time);
  }
  return {...capture,bounds,metricMarkers:markers,metrics,
    maxSampleSpan:metrics.reduce((max,s)=>Math.max(max,s.end!-s.time),capture.maxSampleSpan??capture.samplePeriod)};
}
