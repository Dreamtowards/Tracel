import test from "node:test";
import assert from "node:assert/strict";
import {localQuotaDataset,type QuotaSnapshot} from "@tracel/quota/local";
import {quotaCapture,quotaKey} from "@tracel/quota/model";
import {metricSampleAt} from "@tracel/timeline/model";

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
test("unreported reset inventory stays unknown and an empty archive creates no accounts",()=>{
  const s=reading("a",50);s.reading!.resetCredits=null;
  assert.equal(localQuotaDataset([s],at+1).accounts[0].resetsRemaining,undefined);
  assert.equal(localQuotaDataset([],at).accounts.length,0);
});
