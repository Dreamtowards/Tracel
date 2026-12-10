import { test } from "node:test";
import assert from "node:assert/strict";
import { createHistoryFrameCache, joinHistoryPages, projectHistoryFrame } from "../src/historyFrame";
import { createHistoryReader } from "../src/historyReading";
import { dayRange } from "../src/recordedTimeline";
import type { ArchivePage, StoredObservation } from "../src/native";

const epoch = dayRange("2026-10-20").startMs;
const process = {instanceId:"42:1",processId:42,name:"Editor.exe",executable:"C:/Editor.exe"};
function page(endMs: number, observations: StoredObservation[]): ArchivePage {
    return { observations, nextCursor: observations.at(-1)?.id ?? 0, firstAtMs: observations[0]?.sample.capturedAtMs ?? null,
        lastAtMs: observations.at(-1)?.sample.capturedAtMs ?? null, intervals: {
            apps:[{id:1,startMs:epoch,endMs,value:process}],
            foreground:[{id:1,startMs:epoch,endMs,value:{process,windowId:"1",title:"Document"}}],media:[],idle:[],
        } };
}
function observation(id: number, seconds: number, cpuPercent: number): StoredObservation {
    const capturedAtMs = epoch + seconds * 1000;
    return { id, sample: { capturedAtMs, intervalStartMs: capturedAtMs - 2000, cpuPercent,
        memoryUsedBytes: 8 * 1024 ** 3, memoryTotalBytes: 16 * 1024 ** 3, networkReceiveBytesPerSecond: null,
        networkSendBytesPerSecond: null, diskReadBytesPerSecond: null, diskWriteBytesPerSecond: null,
        audioPeakPercent: null, media: null, errors: [] } };
}
test("60 refreshes publish new tails and state-only changes without freezing or adding context segments", () => {
    const rows: StoredObservation[] = [];
    for (let tick = 1; tick <= 60; tick++) {
        const now = epoch + tick * 2000;
        if (tick % 3) rows.push({ id: tick, sample: {capturedAtMs:now,intervalStartMs:rows.at(-1)?.sample.capturedAtMs ?? epoch,
            cpuPercent:tick,memoryUsedBytes:null,memoryTotalBytes:null,networkReceiveBytesPerSecond:null,networkSendBytesPerSecond:null,
            diskReadBytesPerSecond:null,diskWriteBytesPerSecond:null,audioPeakPercent:null,media:null,errors:[]} });
        const range={start:epoch/1000,end:now/1000};
        const result=projectHistoryFrame(page(now,rows),range,{now,budget:2400,coarse:false,options:{}});
        assert.equal(result.capture.activity.length,1);
        assert.equal(result.capture.activity[0].end,now/1000,"State still advances when no numeric row was appended");
        assert.equal(result.capture.activity[0].contexts.length,1);
        assert.equal(result.stats.foreground,tick*2);
        assert.equal(result.capture.metrics.filter(s=>s.values?.cpu!=null).at(-1)?.values?.cpu,rows.at(-1)?.sample.cpuPercent);
    }
});
test("an interval-only archive refresh remains visible without any numeric rows", () => {
    for(const seconds of [2,4,6]){
        const now=epoch+seconds*1000,range={start:epoch/1000,end:now/1000};
        const result=projectHistoryFrame(page(now,[]),range,{now,budget:1,coarse:false,options:{}});
        assert.equal(result.capture.metrics.length,0);
        assert.equal(result.stats.foreground,seconds);
        assert.equal(result.capture.activity[0].end,now/1000);
    }
});

test("query projection retains activity on both sides of computer midnight", () => {
    const midnight = dayRange("2026-10-21").startMs;
    const range = { start: midnight / 1000 - 900, end: midnight / 1000 + 900 };
    const result = projectHistoryFrame(page(range.end * 1000, []), range,
        { now: range.end * 1000, budget: 1, coarse: false, options: {} });
    assert.equal(result.stats.foreground, 1800);
    assert.equal(result.capture.activity[0].start, range.start);
    assert.equal(result.capture.activity[0].end, range.end);
});

test("a moving Live frame reads one fixed tile, passes the cursor, and refreshes state-only tails", async () => {
    const tile = { start: epoch / 1000, end: epoch / 1000 + 3600 };
    const rows = [observation(1, 2, 0), observation(2, 4, 25), observation(3, 8, 50), observation(4, 3, 75)];
    const plans = [rows.slice(0, 2), rows.slice(0, 2), rows.slice(0, 3), rows];
    const requests: { startMs: number; endMs: number; afterId: number }[] = [];
    const decoded = new Map<ArrayBuffer, ArchivePage>();
    let now = epoch + 4000;
    let worker = createHistoryFrameCache();
    const load = createHistoryReader(async args => {
        requests.push(args);
        const current = plans[requests.length - 1] ?? plans.at(-1)!;
        const bytes = new ArrayBuffer(0), archive = page(now, current);
        decoded.set(bytes, { ...archive, observations: current.filter(row => row.id > args.afterId) });
        return bytes;
    }, async ({ pages, range, tile, ...options }) => worker(pages.map(bytes => {
        const archive = decoded.get(bytes)!;
        decoded.delete(bytes);
        return archive;
    }), range, options, tile), () => now);

    for (let i = 0; i < plans.length; i++) {
        const range = { start: tile.start, end: now / 1000 + 120 };
        const expected = projectHistoryFrame(page(now, plans[i]), range, { now, budget: 2400, coarse: false, options: {} });
        const frame = await load(range, 2400, false, {}, () => true, tile);
        assert.ok(frame);
        assert.deepEqual(frame.capture.metrics, expected.capture.metrics);
        assert.deepEqual(frame.capture.activity, expected.capture.activity);
        assert.deepEqual(frame.stats, expected.stats);
        now += 2000;
    }
    assert.deepEqual(requests.map(args => args.afterId), [0, 2, 2, 3]);
    assert.ok(requests.every(args => args.startMs === epoch && args.endMs === epoch + 3600000));

    worker = createHistoryFrameCache();
    const range = { start: tile.start, end: now / 1000 + 120 };
    assert.ok(await load(range, 2400, false, {}, () => true, tile));
    assert.deepEqual(requests.slice(-2).map(args => args.afterId), [4, 0]);
});

test("a closed tile is reused for an exact clipped selection including gaps and zero", async () => {
    const tile = { start: epoch / 1000, end: epoch / 1000 + 3600 };
    const rows = [observation(1, 2, 100), observation(2, 10, 0), observation(3, 20, 50)];
    const now = epoch + 3610000;
    const snapshot = page(epoch + 21000, rows);
    let reads = 0;
    const worker = createHistoryFrameCache();
    const load = createHistoryReader(async () => { reads++; return new ArrayBuffer(0); }, async ({ pages, range, tile, ...options }) =>
        worker(pages.map(() => snapshot), range, options, tile), () => now);

    const full = await load(tile, 2400, false, {}, () => true, tile);
    const selection = { start: tile.start + 5, end: tile.start + 13 };
    const selected = await load(selection, 1, true, {}, () => true, tile);
    const expected = projectHistoryFrame(snapshot, selection, { now, budget: 1, coarse: true, options: {} });
    assert.ok(full && selected);
    assert.equal(reads, 1);
    assert.equal(selected.stats.metrics.cpu.coverage, 2);
    assert.equal(selected.stats.metrics.cpu.peak, 0);
    assert.deepEqual(selected, expected);
    assert.equal(full.stats.metrics.cpu.coverage, 6);
});

test("split reads preserve maximum observed cursor without treating it as one snapshot", () => {
    const left = page(epoch + 6000, [observation(8, 2, 10), observation(9, 4, 15)]);
    const right = page(epoch + 14000, [observation(9, 4, 15), observation(7, 12, 30)]);
    const joined = joinHistoryPages([left, right]);
    assert.equal(joined.nextCursor, 9);
    assert.deepEqual(joined.observations.map(row => row.id), [8, 9, 7]);
    const range = { start: epoch / 1000, end: epoch / 1000 + 15 };
    const options = { now: range.end * 1000, budget: 1, coarse: true, options: {} };
    const worker = createHistoryFrameCache();
    const full = worker([left, right], range, options);
    assert.ok("frame" in full);
    assert.equal(full.frame.nextCursor, undefined);
    const fixed = worker([left, right], range, options, { range, afterId: 0 });
    assert.ok("frame" in fixed);
    assert.equal(fixed.retainedCursor, undefined);
    assert.deepEqual(worker([right], range, options, { range, afterId: 9 }), { retryFull: true });
});
