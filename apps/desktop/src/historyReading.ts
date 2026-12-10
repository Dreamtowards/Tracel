import type { Range } from "@tracel/timeline/model";
import { retainedHistoryTiles, type HistoryFrame, type HistoryFrameReply, type HistoryFrameRequest } from "./historyFrame";
import type { GpuDisplayOptions } from "./gpuNames";

type QueryTimeline = (args: { startMs: number; endMs: number; afterId: number }) => Promise<ArrayBuffer>;
type Project = (request: HistoryFrameRequest) => Promise<HistoryFrameReply>;

export async function readHistoryChunk(query: QueryTimeline, range: Range, afterId: number, active: () => boolean): Promise<ArrayBuffer[]> {
    if (!active()) return [];
    const startMs = Math.floor(range.start * 1000), endMs = Math.ceil(range.end * 1000);
    try {
        return [await query({ startMs, endMs, afterId })];
    }
    catch (error) {
        if (!/too many (?:state intervals|observations)/i.test(String(error)) || endMs - startMs <= 1000)
            throw error;
        const middle = Math.floor((startMs + endMs) / 2) / 1000;
        const left = await readHistoryChunk(query, { start: range.start, end: middle }, afterId, active);
        const right = await readHistoryChunk(query, { start: middle, end: range.end }, afterId, active);
        return [...left, ...right];
    }
}

/** Serialize reads only for the same fixed tile so IPC and worker can share its cursor. */
export function createHistoryReader(query: QueryTimeline, project: Project, clock = Date.now) {
    const retained = new Map<string, { cursor: number; readAt: number }>();
    const pending = new Map<string, Promise<HistoryFrame | undefined>>();
    return async (range: Range, budget: number, coarse: boolean, options: GpuDisplayOptions, active: () => boolean, fixedRange?: Range): Promise<HistoryFrame | undefined> => {
        if (!fixedRange) {
            const pages = await readHistoryChunk(query, range, 0, active);
            if (!active()) return;
            const reply = await project({ pages, range, budget, coarse, now: clock(), options });
            if ("frame" in reply) return reply.frame;
            throw new Error("Unable to read history range");
        }

        const key = `${fixedRange.start}:${fixedRange.end}`;
        const earlier = pending.get(key);
        const read = async () => {
            if (earlier) await earlier.catch(() => undefined);
            if (!active()) return;
            const cached = retained.get(key);
            let readAt = cached?.readAt ?? 0;
            let afterId = cached?.cursor ?? 0;
            let pages: ArrayBuffer[] = [];
            if (!cached || readAt < fixedRange.end * 1000 + 6000) {
                readAt = clock();
                pages = await readHistoryChunk(query, fixedRange, afterId, active);
            }
            if (!active()) return;
            const send = () => project({ pages, range, tile: { range: fixedRange, afterId }, budget, coarse, now: clock(), options });
            let reply = await send();
            if ("retryFull" in reply) {
                // The worker may have released this tile while other tiles were being loaded.
                retained.delete(key);
                if (!active()) return;
                afterId = 0;
                readAt = clock();
                pages = await readHistoryChunk(query, fixedRange, 0, active);
                if (!active()) return;
                reply = await send();
            }
            if (!("frame" in reply)) throw new Error("Unable to restore a history tile");
            retained.delete(key);
            if (reply.retainedCursor !== undefined) retained.set(key, { cursor: reply.retainedCursor, readAt });
            while (retained.size > retainedHistoryTiles) retained.delete(retained.keys().next().value!);
            return reply.frame;
        };

        const request = read();
        pending.set(key, request);
        try { return await request; }
        finally { if (pending.get(key) === request) pending.delete(key); }
    };
}
