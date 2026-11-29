import type { Capture, MetricSample } from "@tracel/timeline/model";
import {quotaKey, type QuotaDataset} from "./model";

/** A view projection only: real capture, statistics and database records stay untouched. */
export function quotaDisplayCapture(dataset: QuotaDataset, capture: Capture, future: boolean, connect: boolean): Capture {
  const epoch=Date.parse(capture.epoch), now=capture.bounds.end;
  const markers=(capture.metricMarkers??[]).filter(m=>m.kind!=="confirmed" && (future || m.time<=now));
  if(future) for(const account of dataset.accounts){
    const expiries=account.resetExpiriesMs ?? (account.resetExpiresAtMs === undefined?[]:[account.resetExpiresAtMs]);
    const counts=new Map<number,number>();
    for(const at of expiries) if(at>dataset.endMs) counts.set(at,(counts.get(at)??0)+1);
    for(const track of dataset.tracks.filter(t=>t.accountId===account.id)) for(const [at,count] of counts)
      markers.push({id:`expiry:${track.id}:${at}`,key:quotaKey(track.id),time:(at-epoch)/1000,kind:"projected",label:`重置卡到期${count>1?` ×${count}`:""}`});
  }
  const last=markers.reduce((end,m)=>Math.max(end,m.time),now);
  const bounds={...capture.bounds,end:future?Math.max(now+86400,last+3600):now};
  const synthetic: MetricSample[]=[];
  if(connect) for(const track of dataset.tracks){
    // Identity-free CLI reports cannot safely be joined across potential account switches.
    if(track.accountId.endsWith(":cli-local-unverified")) continue;
    let preceding: QuotaDataset["samples"][number] | undefined;
    for(const sample of dataset.samples){
      if(sample.breakInterpolation?.includes(track.id)) preceding=undefined;
      const value=sample.values[track.id];
      if(value===null || value===undefined || !Number.isFinite(value)) continue;
      if(preceding){
        const start=Math.min(preceding.endAt ?? preceding.at+dataset.samplePeriodSeconds*1000,sample.at), end=sample.at;
        const previous=preceding.values[track.id]!;
        // A refill/reset is discontinuous: do not draw a guessed ramp through it.
        const reset=dataset.resets.some(r=>r.trackId===track.id && r.at>preceding!.at && r.at<=end);
        if(start<end && value<=previous && !reset){
          const steps=Math.min(128,Math.ceil((end-start)/(dataset.samplePeriodSeconds*1000)));
          for(let i=0;i<steps && synthetic.length<50000;i++){
            const at=start+(end-start)*i/steps, until=start+(end-start)*(i+1)/steps;
            synthetic.push({time:(at-epoch)/1000,end:(until-epoch)/1000,subject:{kind:"system",id:"quota-interpolated"},
              values:{[quotaKey(track.id)]:previous+(value-previous)*((at-preceding.at)/(end-preceding.at))}});
          }
        }
      }
      preceding=sample;
    }
  }
  // The latest real sample may have a five-minute support cap; never paint it after now.
  const measured=capture.metrics.map(s=>({...s,end:Math.min(now,s.end??s.time+capture.samplePeriod)}));
  const metrics=synthetic.length?[...measured,...synthetic].sort((a,b)=>a.time-b.time):measured;
  return {...capture,bounds,metricMarkers:markers,metrics,
    maxSampleSpan:synthetic.reduce((max,s)=>Math.max(max,s.end!-s.time),capture.maxSampleSpan??capture.samplePeriod)};
}
