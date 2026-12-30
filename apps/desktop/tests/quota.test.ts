import test from "node:test";
import assert from "node:assert/strict";
import {localQuotaDataset,localQuotaWindowName,type QuotaSnapshot} from "@tracel/quota/local";
import {quotaBalanceLabel,quotaCapture,quotaCreditExpiryHue,quotaKey,quotaResetUrgency,quotaTrackName,quotaTrackTitle} from "@tracel/quota/model";
import {metricSampleAt, relativeTime} from "@tracel/timeline/model";
import {quotaDisplayCapture,quotaDisplayFrame,quotaDisplayMetrics,quotaNavigationBounds,quotaOverviewMarkers,quotaPreviousResets,quotaViewport} from "../../../packages/quota/src/display";
import {applyQuotaOrder, reorderIds, sortByOrder} from "../../../packages/quota/src/order";
import {metricSamples} from "../../../packages/timeline/src/metricIndex";
import {metricOverviewGeometry} from "../../../packages/timeline/src/overview";
import {quotaCsv, quotaDiagnostic} from "../src/quotaExport";
import {quotaStatistics} from "@tracel/quota/statistics";
import {quotaAccountNotice, quotaDateKey, quotaDayRange, quotaRangeLabel, quotaResetCreditDescription} from "@tracel/quota/time";

const at=Date.UTC(2026,10,29,10);
const reading=(accountId:string,remaining:number):QuotaSnapshot=>({provider:"codex",at,durationMs:1,executable:"codex.exe",error:null,errorCode:null,reading:{accountId,accountName:accountId,plan:"pro",windows:[{id:"weekly",name:"每周",remaining,resetsAt:at+86400000}],resetCredits:[{expiresAt:at+172800000}]}});

test("quota date keys, archive bounds and labels use the selected zone", () => {
  assert.equal(quotaDateKey(Date.UTC(2026, 11, 8, 18), "Asia/Shanghai"), "2026-12-09");
  const origin = Date.UTC(2026, 2, 8), epoch = new Date(origin).toISOString();
  const zone = "America/New_York";
  const range = quotaDayRange("2026-03-08", epoch, { start: 0, end: 172_800 }, zone);
  assert.deepEqual(range, { start: 5 * 3600, end: 28 * 3600 });
  assert.equal(quotaRangeLabel(epoch, range, zone), "3月8日 00:00 — 24:00");
});

test("missing reset detail retains a dated reference without treating old expirations as current", () => {
  const complete = reading("a", 50);
  complete.reading!.resetCredits = [{ expiresAt: at + 2 * 86400000 }, { expiresAt: at + 4 * 86400000 }];
  const missing = reading("a", 45);
  missing.at = at + 300000;
  missing.reading!.resetCredits = [{ expiresAt: null }, { expiresAt: null }];
  const dataset = localQuotaDataset([complete, missing], missing.at + 1);
  const account = dataset.accounts[0];
  assert.equal(account.resetsRemaining, 2);
  assert.equal(account.resetExpiresAtMs, undefined);
  assert.deepEqual(account.resetExpiriesMs, []);
  assert.deepEqual(account.lastKnownResetCredits, { at, count: 2, expiriesMs: [at + 2 * 86400000, at + 4 * 86400000] });
  const description = quotaResetCreditDescription(account, value => `date:${value}`);
  assert.match(description, /本次采集未返回完整到期明细/);
  assert.match(description, /上次完整记录.*仅供参考/);
  assert.ok(description.includes(`date:${at}`));
  for (const expiry of account.lastKnownResetCredits!.expiriesMs) assert.ok(description.includes(`date:${expiry}`));
  const fresh = localQuotaDataset([complete], complete.at + 1).accounts[0];
  assert.doesNotMatch(quotaResetCreditDescription(fresh, String), /仅供参考/);
  assert.ok(quotaResetCreditDescription(fresh, String).includes(String(at + 4 * 86400000)));
});

test("reset-card references stay within their account and clear after a confirmed empty inventory", () => {
  const complete = reading("a", 50);
  const empty = reading("a", 45); empty.at = at + 300000; empty.reading!.resetCredits = [];
  const missing = reading("a", 40); missing.at = at + 600000; missing.reading!.resetCredits = [{ expiresAt: null }];
  const changedAccount = reading("b", 40); changedAccount.at = at + 900000; changedAccount.reading!.resetCredits = [{ expiresAt: null }];
  const data = localQuotaDataset([complete, empty, missing, changedAccount], at + 900001);
  for (const account of data.accounts) assert.equal(account.lastKnownResetCredits, undefined);
  const changedOnly = localQuotaDataset([complete, changedAccount], at + 900001).accounts.find(account => account.id.endsWith(":b"))!;
  assert.equal(changedOnly.lastKnownResetCredits, undefined);
});

test("estimated five-hour slots extend the known reset without appearing in the overview or export", () => {
  const row = reading("account", 60);
  row.reading!.windows = [
    {id:"codex:300", name:"Codex · 5 小时", cadence:"fiveHours", remaining:60, resetsAt:at+3_600_000},
    {id:"codex:10080", name:"Codex · 每周", cadence:"weekly", remaining:50, resetsAt:at+2*86_400_000},
  ];
  const data = localQuotaDataset([row], at + 1000);
  const raw = quotaCapture(data), plot = quotaDisplayMetrics(data, raw, false, "linear");
  const display = quotaDisplayFrame(data, raw, true, plot, 6);
  const markers = display.metricMarkers!.filter(marker => marker.kind === "estimated");
  const anchor = (at + 3_600_000) / 1000;
  assert.deepEqual(markers.map(marker => (marker.time - anchor) / 3600), [5, 10, 15]);
  assert.match(markers[0].label, /周额度剩余 50%/);
  assert.match(markers[2].label, /用完周额度/);
  assert.ok(display.bounds.end > markers.at(-1)!.time);
  assert.ok(!quotaOverviewMarkers(data, display, quotaKey(data.tracks[0].id)).some(marker => marker.label.includes("推估")));
  assert.ok(!quotaCsv([row], at, at+1)?.includes("推估"));
  assert.equal(quotaDisplayFrame(data,raw,true,plot,0).metricMarkers!.filter(marker=>marker.kind==="estimated").length, 0);
  const single = quotaDisplayFrame(data,raw,true,plot,1).metricMarkers!.filter(marker=>marker.kind==="estimated");
  assert.deepEqual(single.map(marker=>marker.time), [anchor + 5 * 3600]);
});

test("weekly forecast rounds up, stops at the weekly reset, and requires a matching provider and latest window", () => {
  const row = reading("account", 60);
  const short = {id:"codex:300", name:"Codex · 5 小时", remaining:0, resetsAt:at+3_600_000};
  const week = {id:"codex:10080", name:"Codex · 每周", remaining:100, resetsAt:at+2*86_400_000};
  row.reading!.windows = [short, week];
  const estimate = (rows: QuotaSnapshot[]) => {
    const data = localQuotaDataset(rows, at + 1000);
    return quotaDisplayCapture(data, quotaCapture(data), true, false).metricMarkers!.filter(marker => marker.kind === "estimated");
  };
  assert.equal(estimate([row]).length, 6);
  week.remaining = 51;
  assert.equal(estimate([row]).length, 4);
  week.resetsAt = at + 11 * 3_600_000;
  assert.equal(estimate([row]).length, 1);
  week.remaining = 0;
  assert.equal(estimate([row]).length, 0);
  week.remaining = 50;
  assert.equal(estimate([{ ...row, provider: "antigravity" }]).length, 0);
  assert.equal(estimate([row, { ...row, at: at + 500, reading: { ...row.reading!, windows: [short] } }]).length, 0);
});

test("Antigravity forecasts use the weekly balance and full-window ratio of each CLI model group", () => {
  const row = { ...reading("cli-local-unverified", 100), provider: "antigravity" };
  const shortReset = at + 3_600_000, weekReset = at + 2 * 86_400_000;
  const geminiWeek = { id: "gemini-weekly", name: "Gemini Models · Weekly Limit Remaining", remaining: 100, resetsAt: weekReset };
  const claudeWeek = { id: "3p-weekly", name: "Claude and GPT Models · Weekly Limit Remaining", remaining: 100, resetsAt: weekReset };
  row.reading!.windows = [
    { id: "gemini-5h", name: "Gemini Models · Five Hour Limit Remaining", remaining: 0, resetsAt: shortReset },
    claudeWeek,
    { id: "3p-5h", name: "Claude and GPT Models · Five Hour Limit Remaining", remaining: 0, resetsAt: shortReset },
    geminiWeek,
  ];
  const steps = () => {
    const data = localQuotaDataset([row], at + 1000);
    const display = quotaDisplayCapture(data, quotaCapture(data), true, false);
    const offsets = (id: string) => display.metricMarkers!
      .filter(marker => marker.kind === "estimated" && marker.key === quotaKey(`antigravity:cli-local-unverified:${id}`))
      .map(marker => (marker.time - shortReset / 1000) / 3600);
    return [offsets("gemini-5h"), offsets("3p-5h")];
  };
  assert.deepEqual(steps(), [[5, 10, 15, 20], [5, 10]]);
  geminiWeek.remaining = claudeWeek.remaining = 50;
  assert.deepEqual(steps(), [[5, 10], [5]]);
  geminiWeek.remaining = 0;
  claudeWeek.remaining = 51;
  assert.deepEqual(steps(), [[], [5, 10]]);
  claudeWeek.resetsAt = shortReset + 10 * 3_600_000;
  assert.deepEqual(steps(), [[], [5]]);
  row.reading!.windows.splice(row.reading!.windows.indexOf(claudeWeek), 1);
  geminiWeek.remaining = 50;
  assert.deepEqual(steps(), [[5, 10], []]);
});

test("moving forecast bounds preserve manual view and overview sizes while live follows the clock", () => {
  const view = { start: 240_000, end: 270_000 };
  const overview = { start: 90_000, end: 300_000 };
  const refreshed = { start: 100_000, end: 220_000 };
  const bounds = quotaNavigationBounds(refreshed, true, view, overview);
  assert.deepEqual(bounds, { start: overview.start, end: overview.end });
  assert.deepEqual(quotaViewport(view, bounds, 120_000, false, true), view);
  const first = quotaViewport(view, { ...refreshed, end: 400_000 }, 140_000, true, true);
  const next = quotaViewport(view, refreshed, 140_030, true, true);
  assert.deepEqual(next, { start: first.start + 30, end: first.end + 30 });
});

test("clock-only frames reuse the curve and index while clipping metrics at each live boundary", () => {
  const data = localQuotaDataset([reading("a", 60)], at + 1000);
  const raw = quotaCapture(data), plot = quotaDisplayMetrics(data, raw, false, "linear");
  const first = quotaDisplayFrame(data, raw, true, plot, 6);
  const second = quotaDisplayFrame(data, {...raw, bounds:{...raw.bounds, end:raw.bounds.end + 30}}, true, plot, 6);
  const key = quotaKey(data.tracks[0].id);
  assert.equal(first.metrics, second.metrics);
  for (const frame of [first, second]) {
    assert.equal(metricSampleAt(frame, frame.metricEnd!, key), null);
    assert.equal([...metricSamples(frame, key, frame.bounds)].at(-1)!.end, frame.metricEnd);
  }
});

test("quota export preserves zero and failed checks, and diagnostics hide user paths", () => {
  const row = {...reading("person@example.invalid", 0), executable:"C:\\Users\\SampleUser\\AppData\\codex.exe"};
  row.reading!.windows[0].name = "=2+2";
  const failed = {...row, at:at+1, reading:null, errorCode:"timeout"};
  const csv = quotaCsv([failed,row,{...row, at:at+2}], at, at+2)!;
  assert.match(csv, /codex,1,'=2\+2,0,/);
  assert.match(csv, /timeout/);
  assert.equal(csv.trim().split("\r\n").length, 3);
  assert.doesNotMatch(csv, /example\.invalid|SampleUser/);
  assert.equal(quotaDiagnostic(row).executable, "%USERPROFILE%\\AppData\\codex.exe");
  assert.equal(quotaDiagnostic({...row, executable:"D:\\home\\SampleUser\\codex.exe"}).executable, "codex.exe");
  assert.doesNotMatch(JSON.stringify(quotaDiagnostic(row)), /example\.invalid|SampleUser/);
});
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

test("last reported reset remains visible after a failure or missing timestamp, scoped to its account and window", () => {
  const original = reading("a", 60);
  const resetAt = original.reading!.windows[0].resetsAt!;
  const failed = { ...original, at: at + 60_000, reading: null, error: "Timeout" };
  const missing = reading("a", 50);
  missing.at = at + 120_000;
  missing.reading!.windows[0].resetsAt = null;
  const other = reading("b", 70);
  other.at = at + 180_000;
  const id = "codex:a:weekly";
  for (const rows of [[original, failed], [original, failed, missing, other]]) {
    const dataset = localQuotaDataset(rows, at + 240_000);
    assert.deepEqual([...quotaPreviousResets(dataset)], [[id, { at: resetAt, sampledAt: at }]]);
    const frame = quotaDisplayCapture(dataset, quotaCapture(dataset), true, false);
    const markers = frame.metricMarkers!.filter(marker => marker.key === quotaKey(id) && marker.icon === "rotate");
    assert.equal(markers.length, 1);
    assert.equal(markers[0].time, resetAt / 1000);
    assert.match(markers[0].label, /上次报告/);
  }
  const expired = localQuotaDataset([original, missing], resetAt + 1000);
  assert.equal(quotaPreviousResets(expired).get(id)?.at, resetAt);
  assert.ok(!quotaDisplayCapture(expired, quotaCapture(expired), true, false).metricMarkers!.some(marker => marker.key === quotaKey(id) && marker.icon === "rotate"));
  const recovered = localQuotaDataset([original, missing, { ...original, at: at + 240_000 }], at + 300_000);
  assert.equal(quotaPreviousResets(recovered).size, 0);
  assert.equal(quotaDisplayCapture(recovered, quotaCapture(recovered), true, false).metricMarkers![0].label, "自动重置");
});

test("freshness and last balances stay separate for each provider, account and window", () => {
  const first = reading("a", 0);
  const failure = {...first, at: at + 60_000, reading: null, error: "Timeout"};
  const cursor = {...reading("a", 80), provider: "cursor", at: at + 120_000};
  const dataset = localQuotaDataset([first, failure, cursor], cursor.at + 1);
  const codexAccount = dataset.accounts.find(account => account.provider === "codex")!;
  const cursorAccount = dataset.accounts.find(account => account.provider === "cursor")!;
  assert.equal(dataset.latestSuccessMs, cursor.at);
  assert.deepEqual(quotaAccountNotice(codexAccount, 300, cursor.at), {at, failed:true, label:"2分钟前"});
  assert.equal(quotaAccountNotice(cursorAccount, 300, cursor.at + 599_999), null);
  assert.deepEqual(quotaAccountNotice(cursorAccount, 300, cursor.at + 600_000), {at:cursor.at, failed:false, label:"10分钟前"});
  const codexWindow = dataset.tracks.find(track => track.accountId === codexAccount.id)!;
  assert.deepEqual(codexWindow.lastReading, { at, remaining: 0 });
  assert.equal(metricSampleAt(quotaCapture(dataset), (at + 61_000) / 1_000, quotaKey(codexWindow.id)), null);

  const switched = {...reading("b", 70), at: at + 180_000};
  const sameAccountAgain = {...reading("a", 20), at: at + 240_000};
  const recovered = localQuotaDataset([first, failure, cursor, switched, sameAccountAgain], sameAccountAgain.at + 1);
  assert.equal(quotaAccountNotice(recovered.accounts.find(account => account.id === "codex:a")!, 300, recovered.endMs), null);
  assert.deepEqual(recovered.tracks.find(track => track.id === codexWindow.id)!.lastReading, { at:sameAccountAgain.at, remaining:20 });
  assert.equal(recovered.accounts.find(account => account.id === "codex:b")!.lastSuccessfulAtMs, switched.at);
});
test("account identity is separate from default labels and legacy Codex cycles retain their duration", () => {
  const row = reading("a@example.invalid", 50);
  row.reading!.windows[0].id = "codex:300";
  row.reading!.windows[0].name = "Codex · 5 小时";
  const dataset = localQuotaDataset([row], at + 1);
  assert.equal(dataset.accounts[0].name, "Codex");
  assert.equal(dataset.accounts[0].identity, "a@example.invalid");
  assert.equal(dataset.tracks[0].name, "5 小时");
  assert.equal(dataset.tracks[0].periodLabel, "5 小时");
  assert.equal(quotaTrackName(dataset.tracks[0]), "5 小时");
  assert.equal(dataset.tracks[0].cycleMs, 18_000_000);
  assert.ok(!quotaCapture(dataset).metricGroups![0].name.includes("@"));
});

test("Antigravity tracks shorten repeated service wording and surface a distinct cycle", () => {
  const window = reading("a", 50).reading!.windows[0];
  assert.equal(localQuotaWindowName("antigravity", {...window, name:"Gemini Models · Gemini Models Weekly Limited Limited Remaining"}), "Gemini 模型 · 每周");
  assert.equal(localQuotaWindowName("antigravity", {...window, name:"Gemini Models · Claude Models Five Hours Remaining"}), "Claude 模型 · 5 小时");
  const row = {...reading("a", 50), provider: "antigravity"};
  row.reading!.windows[0].name = "Gemini Models · 5 Hours Remaining";
  assert.equal(quotaTrackTitle(localQuotaDataset([row], at + 1).tracks[0]).badge, "5 小时");
  assert.equal(localQuotaWindowName("cursor", {...window, name:"套餐总额度"}), "套餐总额度 · 每月");
});

test("Cursor reports a monthly cycle and reset-card expiry changes monotonically from gold to red", () => {
  const cursor = {...reading("a", 50), provider: "cursor"};
  const [track] = localQuotaDataset([cursor], at + 1).tracks;
  assert.equal(track.periodLabel, "每月");
  assert.deepEqual(quotaTrackTitle(track), {name: track.name, badge: "每月"});
  const day = 86_400_000;
  const hues = [10, 7, 5, 2, 1, 0].map(days => quotaCreditExpiryHue(at + days * day, at));
  assert.equal(hues[0], hues[1]);
  assert.ok(hues[1] > hues[2] && hues[2] > hues[3] && hues[3] > hues[4]);
  assert.equal(hues[4], hues[5]);
});

test("quota headers display the cycle once, regardless of the tool", () => {
  assert.deepEqual(quotaTrackTitle({name:"每周", periodLabel:"每周"}), {name:"每周"});
  assert.deepEqual(quotaTrackTitle({name:"5小时", periodLabel:"5 小时"}), {name:"5 小时"});
  assert.deepEqual(quotaTrackTitle({name:"Gemini 模型（5小时）", periodLabel:"5 小时"}), {name:"Gemini 模型", badge:"5 小时"});
  assert.deepEqual(quotaTrackTitle({name:"模型 · 每周 · Pro", periodLabel:"每周"}), {name:"模型 · Pro", badge:"每周"});
  assert.deepEqual(quotaTrackTitle({name:"套餐总额度", periodLabel:"每月"}), {name:"套餐总额度", badge:"每月"});
  assert.deepEqual(quotaTrackTitle({name:"15 小时模型", periodLabel:"5 小时"}), {name:"15 小时模型", badge:"5 小时"});
});

test("typed windows retain measured credits and explicit cadence without changing their percentage series", () => {
  const qoder = {...reading("qoder", 25), provider: "qoder"};
  const original = {unit:"credits", remaining:25, limit:100} as const;
  qoder.reading!.windows = [{id:"plan", name:"套餐积分", remaining:25, resetsAt:null, balance:original}];
  const changed = {...qoder, at:at + 120_000, reading:{...qoder.reading!, windows:[
    {...qoder.reading!.windows[0], remaining:12.5, balance:{unit:"credits" as const, remaining:31.25, limit:250}},
  ]}};
  const go = {...reading("go", 80), provider: "opencode-go"};
  go.reading!.windows = [{id:"weekly", name:"套餐", cadence:"weekly", remaining:80, resetsAt:at+86400000}];
  const dataset = localQuotaDataset([qoder, changed, go], changed.at + 1);
  const creditTrack = dataset.tracks.find(track => track.id.endsWith(":plan"))!;
  const goTrack = dataset.tracks.find(track => track.id.startsWith("opencode-go:"))!;
  const amount = creditTrack.lastReading!.balance!;
  assert.equal(quotaBalanceLabel(amount, "withLimit"), "31.25 / 250 积分");
  assert.equal(quotaBalanceLabel(original), "25 积分");
  assert.equal(goTrack.periodLabel, "每周");
  assert.equal(goTrack.cycleMs, 7 * 86_400_000);
  assert.deepEqual(dataset.samples.flatMap(sample => sample.values[creditTrack.id] ?? []), [25, 12.5]);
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

test("quota overview includes weekly and monthly resets once even when a short window is selected", () => {
  const codex = reading("codex-account", 50);
  const cursor = {...reading("cursor-account", 80), provider: "cursor"};
  const day = 86_400_000;
  codex.reading!.windows = [
    {id:"codex:300", name:"Codex · 5 小时", remaining:50, resetsAt:at + 3600000},
    {id:"codex:10080", name:"Codex · 每周", remaining:70, resetsAt:at + 2 * day},
  ];
  cursor.reading!.windows = [
    {id:"plan", name:"套餐总额度", remaining:80, resetsAt:at + 3 * day},
    {id:"api", name:"API 模型", remaining:60, resetsAt:at + 3 * day},
  ];
  const dataset = localQuotaDataset([codex, cursor], at + 1);
  const raw = quotaCapture(dataset);
  const selected = quotaKey(dataset.tracks[0].id);
  const markers = quotaOverviewMarkers(dataset, quotaDisplayCapture(dataset, raw, true, false), selected);
  assert.deepEqual(markers.map(marker => [marker.label, marker.dashArray]), [
    ["每周自动重置", "4 3"], ["每月自动重置", null], ["重置卡到期", undefined],
  ]);
  assert.deepEqual(quotaOverviewMarkers(dataset, quotaDisplayCapture(dataset, raw, false, false), selected), []);
});

test("gap interpolation is display-only, keeps reset jumps and never crosses observed account switches",()=>{
  const first=reading("a",80), last={...reading("a",40),at:at+3600000};
  const failed={...first,at:at+600000,reading:null,error:"failed"};
  const data=localQuotaDataset([first,failed,last],last.at+60000),raw=quotaCapture(data),key=quotaKey(data.tracks[0].id);
  const range={start:at/1000,end:last.at/1000};
  const before=quotaStatistics(raw,key,range), display=quotaDisplayCapture(data,raw,true,true);
  const mid=(at+1800000)/1000;
  assert.equal(metricSampleAt(raw,mid,key),null);
  const estimate=metricSampleAt(display,mid,key);
  assert.equal(estimate?.subject.id,"quota-interpolated");
  assert.equal(estimate?.gapEstimate,true);
  assert.ok(estimate!.values![key]!>40 && estimate!.values![key]!<80);
  assert.equal(metricSampleAt(display,at/1000+1,key)?.gapEstimate,undefined);
  assert.deepEqual(metricOverviewGeometry(display,key).estimatedSpans,[{start:(at+300000)/1000,end:last.at/1000}]);
  assert.deepEqual(quotaStatistics(raw,key,range),before);
  assert.equal(metricSampleAt(display,raw.bounds.end+1,key),null);
  const resetData={...data,resets:[{id:"reset",trackId:data.tracks[0].id,at:at+1800000,kind:"projected" as const}]};
  const withReset=quotaDisplayCapture(resetData,raw,true,true);
  assert.equal(metricSampleAt(withReset,mid-1,key)?.values?.[key],80);
  assert.equal(metricSampleAt(withReset,mid,key)?.values?.[key],40);
  const switched=localQuotaDataset([first,{...reading("b",70),at:at+600000},last],last.at+60000);
  assert.equal(metricSampleAt(quotaDisplayCapture(switched,quotaCapture(switched),true,true),mid,key),null);
  const increase=localQuotaDataset([reading("a",40),{...reading("a",80),at:last.at}],last.at+60000);
  const recovered=metricSampleAt(quotaDisplayCapture(increase,quotaCapture(increase),true,true),mid,key);
  assert.equal(recovered?.gapEstimate,true);
  assert.ok(recovered!.values![key]!>40 && recovered!.values![key]!<80);
});

test("a long Codex gap uses the earlier reported reset even after the latest reset date changes", () => {
  const first = reading("a", 20);
  const last = { ...reading("a", 65), at: at + 3 * 86400000 };
  const resetAt = at + 5 * 3600000;
  first.reading!.windows[0].resetsAt = resetAt;
  last.reading!.windows[0].resetsAt = last.at + 3600000;
  const dataset = localQuotaDataset([first, last], last.at + 60000);
  const raw = quotaCapture(dataset);
  const key = quotaKey(dataset.tracks[0].id);
  assert.equal(dataset.resets[0].at, last.at + 3600000);
  assert.equal(metricSampleAt(quotaDisplayCapture(dataset, raw, false, false), resetAt / 1000, key), null);
  for (const method of ["step", "linear", "smooth"] as const) {
    const projected = quotaDisplayCapture(dataset, raw, false, true, method);
    assert.equal(metricSampleAt(projected, resetAt / 1000 - 1, key)?.values?.[key], 20);
    assert.equal(metricSampleAt(projected, resetAt / 1000, key)?.values?.[key], 65);
    assert.equal(metricSampleAt(projected, last.at / 1000 - 1, key)?.gapEstimate, true);
    assert.equal(metricSampleAt(projected, last.at / 1000, key)?.gapEstimate, undefined);
  }
});

test("opt-in connects long gaps within the same unidentified Antigravity source", () => {
  const first = { ...reading("cli-local-unverified", 90), provider: "antigravity" };
  const last = { ...reading("cli-local-unverified", 30), provider: "antigravity", at: at + 26 * 3600000 };
  first.reading!.windows[0].resetsAt = null;
  last.reading!.windows[0].resetsAt = null;
  const dataset = localQuotaDataset([first, last], last.at + 3600000);
  const raw = quotaCapture(dataset);
  const key = quotaKey(dataset.tracks[0].id);
  const gapStart = (at + 300000) / 1000, gapEnd = last.at / 1000;
  const quarter = gapStart + (gapEnd - gapStart) / 4;
  assert.equal(metricSampleAt(quotaDisplayCapture(dataset, raw, false, false), quarter, key), null);
  for (const [method, expected] of [["step", 90], ["linear", 75], ["smooth", 80.625]] as const) {
    const projected = quotaDisplayCapture(dataset, raw, false, true, method);
    const estimate = metricSampleAt(projected, quarter, key);
    assert.equal(estimate?.gapEstimate, true);
    assert.equal(estimate?.values?.[key], expected);
    assert.equal(metricSampleAt(projected, gapEnd, key)?.values?.[key], 30);
    assert.equal(metricSampleAt(projected, gapEnd + 301, key), null);
  }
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

test("relativeTime formats past and future offsets compactly for tooltips", () => {
  const now = Date.UTC(2026, 11, 28, 12, 0, 0);
  assert.equal(relativeTime(now - 2_000, now, "zh-CN"), "刚刚");
  assert.equal(relativeTime(now - 30_000, now, "zh-CN"), "30秒前");
  assert.equal(relativeTime(now - 45 * 60_000, now, "zh-CN"), "45分钟前");
  assert.equal(relativeTime(now - (7 * 3600 + 30 * 60) * 1000, now, "zh-CN"), "7小时30分钟前");
  assert.equal(relativeTime(now + (3 * 3600 + 20 * 60) * 1000, now, "zh-CN"), "3小时20分钟后");
  assert.equal(relativeTime(now + 2 * 3600 * 1000, now, "zh-CN"), "2小时后");
  assert.equal(relativeTime(now + (2 * 86400 + 5 * 3600) * 1000, now, "zh-CN"), "2天5小时后");
  assert.equal(relativeTime(now - (1 * 3600 + 50 * 60) * 1000, now, "en"), "1h 50min ago");
  assert.equal(relativeTime(now + (3 * 3600 + 20 * 60) * 1000, now, "en"), "3h 20min from now");
});

test("quota ordering reorders accounts and lanes within each account while keeping new items appended", () => {
  assert.deepEqual(reorderIds(["a", "b", "c"], "a", 3), ["b", "c", "a"]);
  assert.deepEqual(reorderIds(["a", "b", "c"], "c", 0), ["c", "a", "b"]);
  assert.deepEqual(sortByOrder([{ id: "x" }, { id: "a" }, { id: "b" }], ["b", "a"]).map(i => i.id), ["b", "a", "x"]);

  const codex = reading("codex-a", 80);
  codex.reading!.windows = [
    { id: "codex:300", name: "5 小时", remaining: 80, resetsAt: at + 3600_000 },
    { id: "codex:10080", name: "每周", remaining: 70, resetsAt: at + 86400_000 },
  ];
  const cursor = { ...reading("cursor-b", 60), provider: "cursor" };
  cursor.reading!.windows = [
    { id: "plan", name: "套餐", remaining: 60, resetsAt: at + 86400_000 },
    { id: "api", name: "API", remaining: 50, resetsAt: at + 86400_000 },
  ];
  const dataset = localQuotaDataset([codex, cursor], at + 1000);
  const reordered = applyQuotaOrder(
    dataset,
    ["cursor:cursor-b", "codex:codex-a"],
    { "codex:codex-a": ["codex:codex-a:codex:10080", "codex:codex-a:codex:300"] },
  );
  assert.deepEqual(reordered.accounts.map(a => a.id), ["cursor:cursor-b", "codex:codex-a"]);
  assert.deepEqual(reordered.tracks.filter(t => t.accountId === "codex:codex-a").map(t => t.id), [
    "codex:codex-a:codex:10080",
    "codex:codex-a:codex:300",
  ]);
  const capture = quotaCapture(reordered);
  assert.deepEqual(capture.metricGroups!.map(g => g.id), ["account:cursor:cursor-b", "account:codex:codex-a"]);
  assert.equal(capture.metricGroups![1].tracks.map(t => t.id).join(","), [
    "codex:codex-a:codex:10080",
    "codex:codex-a:codex:300",
  ].join(","));
});

test("failed quota attempts become track failure markers without polluting overview or reset counts", () => {
  const ok = reading("a", 80);
  const failed: QuotaSnapshot = {
    ...ok,
    at: at + 300_000,
    reading: null,
    errorCode: "timeout",
    error: "Request timed out",
  };
  const failedNoMsg: QuotaSnapshot = {
    ...ok,
    at: at + 600_000,
    reading: null,
    errorCode: "cli_not_found",
    error: null,
  };
  const dataset = localQuotaDataset([ok, failed, failedNoMsg], at + 900_000);
  assert.equal(dataset.failures?.length, 2);
  const raw = quotaCapture(dataset);
  const key = quotaKey(dataset.tracks[0].id);
  const rawFailures = raw.metricMarkers!.filter(marker => marker.kind === "failure");
  assert.equal(rawFailures.length, 2);
  assert.equal(rawFailures[0].label, "采集失败");
  assert.equal(rawFailures[0].detail, "Request timed out (timeout)");
  assert.equal(rawFailures[1].detail, "cli_not_found");
  assert.equal(rawFailures[0].time, (at + 300_000) / 1000);

  for (const future of [false, true]) {
    const frame = quotaDisplayCapture(dataset, raw, future, false);
    assert.equal(frame.metricMarkers!.filter(marker => marker.kind === "failure").length, 2);
    assert.ok(!quotaOverviewMarkers(dataset, frame, key).some(marker => marker.label.includes("失败")));
  }
  assert.equal(quotaStatistics(raw, key, { start: at / 1000, end: (at + 900_000) / 1000 }).resets, 0);

  // Failures without any prior successful reading for that provider have no track to attach to.
  const orphanDataset = localQuotaDataset([failed], at + 900_000);
  assert.equal(orphanDataset.failures, undefined);
  assert.equal(quotaCapture(orphanDataset).metricMarkers!.length, 0);
});
