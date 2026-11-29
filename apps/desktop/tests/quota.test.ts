import test from "node:test";
import assert from "node:assert/strict";
import {localQuotaDataset,localQuotaWindowName,type QuotaSnapshot} from "@tracel/quota/local";
import {quotaCapture,quotaKey,quotaResetUrgency} from "@tracel/quota/model";
import {metricSampleAt} from "@tracel/timeline/model";
import {quotaDisplayCapture} from "../../../packages/quota/src/display";
import {quotaStatistics} from "@tracel/quota/statistics";

const at=Date.UTC(2026,10,29,10);
const reading=(accountId:string,remaining:number):QuotaSnapshot=>({provider:"codex",at,durationMs:1,executable:"codex.exe",error:null,errorCode:null,reading:{accountId,accountName:accountId,plan:"pro",windows:[{id:"weekly",name:"每周",remaining,resetsAt:at+86400000}],resetCredits:[{expiresAt:at+172800000}]}});
test("quota history preserves observed zero, failures and independent accounts",()=>{
  const first=reading("a",0);
  const failed={...first,at:at+60000,reading:null,error:"Timeout",errorCode:"timeout"};
  const second={...reading("b",75),at:at+120000};
  const dataset=localQuotaDataset([first,failed,second],at+120001);
  assert.equal(dataset.accounts.length,2);
  const capture=quotaCapture(dataset);
  const key=quotaKey(dataset.tracks[0].id);
  assert.equal(metricSampleAt(capture,at/1000,key)?.values?.[key],0);
  assert.equal(metricSampleAt(capture,(at+61000)/1000,key),null);
  assert.equal(dataset.accounts[0].resetsRemaining,1);
  assert.equal(dataset.accounts[0].resetExpiresAtMs,at+172800000);
  assert.equal(dataset.samples[2].values[dataset.tracks[0].id],undefined);
});
test("old balances expire instead of advancing to every UI refresh",()=>{
  const dataset=localQuotaDataset([reading("a",40)],at+600000);
  const capture=quotaCapture(dataset);
  assert.equal(dataset.latestSuccessMs,at);
  assert.equal(metricSampleAt(capture,capture.bounds.end-.001,quotaKey(dataset.tracks[0].id)),null);
});
test("account identity is separate from default labels and legacy Codex cycles retain their duration", () => {
  const row = reading("a@example.invalid", 50);
  row.reading!.windows[0].id = "codex:300";
  row.reading!.windows[0].name = "Codex · 5 小时";
  const dataset = localQuotaDataset([row], at + 1);
  assert.equal(dataset.accounts[0].name, "Codex");
  assert.equal(dataset.accounts[0].identity, "a@example.invalid");
  assert.equal(dataset.tracks[0].name, "5 小时");
  assert.equal(dataset.tracks[0].cycleMs, 18_000_000);
  assert.ok(!quotaCapture(dataset).metricGroups![0].name.includes("@"));
});

test("Antigravity tracks shorten repeated service wording and surface a distinct cycle", () => {
  const window = reading("a", 50).reading!.windows[0];
  assert.equal(localQuotaWindowName("antigravity", {...window, name:"Gemini Models · Gemini Models Weekly Limited Limited Remaining"}), "Gemini 模型 · 每周");
  assert.equal(localQuotaWindowName("antigravity", {...window, name:"Gemini Models · Claude Models Five Hours Remaining"}), "Claude 模型 · 5 小时");
  assert.equal(localQuotaWindowName("cursor", {...window, name:"套餐总额度"}), "套餐总额度");
});

test("reset urgency starts in the final 40 percent of each cycle", () => {
  const hour = 3_600_000;
  assert.equal(quotaResetUrgency(at + 4.9 * hour, at, 5 * hour), 0);
  assert.equal(quotaResetUrgency(at + hour, at, 5 * hour), .5);
  assert.equal(quotaResetUrgency(at + 6 * 24 * hour, at, 30 * 24 * hour), .5);
  assert.equal(quotaResetUrgency(at + hour, at, undefined), 0);
});
test("unreported reset inventory stays unknown and an empty archive creates no accounts",()=>{
  const s=reading("a",50);s.reading!.resetCredits=null;
  assert.equal(localQuotaDataset([s],at+1).accounts[0].resetsRemaining,undefined);
  assert.equal(localQuotaDataset([],at).accounts.length,0);
});

test("future display includes reported resets and individual credit expirations, never future balances",()=>{
  const s=reading("a",50);s.reading!.resetCredits=[{expiresAt:at+172800000},{expiresAt:at+259200000},{expiresAt:null}];
  const data=localQuotaDataset([s],at+60000), raw=quotaCapture(data), key=quotaKey(data.tracks[0].id);
  const display=quotaDisplayCapture(data,raw,true,false);
  assert.equal(display.metricMarkers?.filter(m=>m.label.startsWith("重置卡到期")).length,2);
  assert.ok(display.bounds.end>raw.bounds.end);
  assert.equal(metricSampleAt(display,raw.bounds.end+1,key),null);
  const hidden=quotaDisplayCapture(data,raw,false,false);
  assert.deepEqual(hidden.bounds,raw.bounds);
  assert.equal(hidden.metricMarkers?.length,0);
  assert.equal(data.accounts[0].resetExpiresAtMs,undefined); // mixed unknown expirations stay unknown
  const stats=quotaStatistics(raw,key,{start:at/1000,end:raw.bounds.end+86400});
  assert.equal(stats.elapsedSeconds,60);
  assert.equal(stats.coverage,1);
  const futureOnly=quotaStatistics(raw,key,{start:raw.bounds.end+1,end:raw.bounds.end+3600});
  assert.equal(futureOnly.elapsedSeconds,0);
  assert.equal(futureOnly.first,null);
});

test("gap interpolation is display-only, stops at real endpoints and never crosses resets or account switches",()=>{
  const first=reading("a",80), last={...reading("a",40),at:at+3600000};
  const failed={...first,at:at+600000,reading:null,error:"failed"};
  const data=localQuotaDataset([first,failed,last],last.at+60000),raw=quotaCapture(data),key=quotaKey(data.tracks[0].id);
  const range={start:at/1000,end:last.at/1000};
  const before=quotaStatistics(raw,key,range), display=quotaDisplayCapture(data,raw,true,true);
  const mid=(at+1800000)/1000;
  assert.equal(metricSampleAt(raw,mid,key),null);
  const estimate=metricSampleAt(display,mid,key);
  assert.equal(estimate?.subject.id,"quota-interpolated");
  assert.ok(estimate!.values![key]!>40 && estimate!.values![key]!<80);
  assert.deepEqual(quotaStatistics(raw,key,range),before);
  assert.equal(metricSampleAt(display,raw.bounds.end+1,key),null);
  const resetData={...data,resets:[{id:"reset",trackId:data.tracks[0].id,at:at+1800000,kind:"projected" as const}]};
  assert.equal(metricSampleAt(quotaDisplayCapture(resetData,raw,true,true),mid,key),null);
  const switched=localQuotaDataset([first,{...reading("b",70),at:at+600000},last],last.at+60000);
  assert.equal(metricSampleAt(quotaDisplayCapture(switched,quotaCapture(switched),true,true),mid,key),null);
  const increase=localQuotaDataset([reading("a",40),{...reading("a",80),at:last.at}],last.at+60000);
  assert.equal(metricSampleAt(quotaDisplayCapture(increase,quotaCapture(increase),true,true),mid,key),null);
});

test("interpolation method applies globally to every track and keeps current readings and gaps independent",()=>{
  const one=reading("a",80),two={...reading("b",60),provider:"cursor"};
  const snapshots=[one,two,{...reading("a",40),at:at+300000},{...reading("b",20),provider:"cursor",at:at+300000}];
  const dataset=localQuotaDataset(snapshots,at+360000),raw=quotaCapture(dataset),quarter=(at+75000)/1000;
  for(const [method,expected] of [["step",[80,60]],["linear",[70,50]],["smooth",[73.75,53.75]]] as const){
    const display=quotaDisplayCapture(dataset,raw,true,false,method);
    dataset.tracks.forEach((track,index)=>assert.equal(metricSampleAt(display,quarter,quotaKey(track.id))?.values?.[quotaKey(track.id)],expected[index]));
  }
  assert.equal(metricSampleAt(raw,quarter,quotaKey(dataset.tracks[0].id))?.values?.[quotaKey(dataset.tracks[0].id)],80);
  const gapped=localQuotaDataset([one,{...reading("a",40),at:at+3600000}],at+3660000),gappedRaw=quotaCapture(gapped),key=quotaKey(gapped.tracks[0].id);
  assert.equal(metricSampleAt(quotaDisplayCapture(gapped,gappedRaw,true,false,"smooth"),(at+1800000)/1000,key),null);
  const held=metricSampleAt(quotaDisplayCapture(gapped,gappedRaw,true,true,"step"),(at+1800000)/1000,key);
  assert.equal(held?.values?.[key],80);
  assert.equal(held?.subject.id,"quota-interpolated");
});
