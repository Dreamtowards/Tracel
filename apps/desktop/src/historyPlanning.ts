import type { Range } from "@tracel/timeline/model";
import { getLocalTimeZone } from "@tracel/timeline/time-zone";
import { dayRange, localDate } from "./recordedTimeline";

/** Calendar-day batches amortize IPC and SQL work without dropping observations. */
export function historyTiles(range: Range, timeZone = getLocalTimeZone()) {
    const daily = range.end - range.start > 2 * 86400;
    const result: { range: Range; key: string }[] = [];
    const dayStart = dayRange(localDate(new Date(range.start * 1000), timeZone), timeZone).startMs / 1000;
    let start = daily ? dayStart : dayStart + Math.floor((range.start - dayStart) / 3600) * 3600;
    while (start < range.end) {
        const midnight = dayRange(localDate(new Date(start * 1000), timeZone), timeZone).endMs / 1000;
        const limit = start + (daily ? 25 * 3600 : 3600);
        const end = midnight > start ? Math.min(limit, midnight) : limit;
        result.push({ range: { start, end }, key: `${start}:${end}` });
        start = end;
    }
    return result;
}

export { overviewContext as historyContext } from "@tracel/timeline/history";

export function historyBudget(range: Range, viewSpan = range.end - range.start) {
    // Bound the entire view, not each day independently; quantized levels reuse nearby zooms.
    const target = Math.max(1, Math.min(256, 2400 * (range.end - range.start) / viewSpan));
    return 2 ** Math.floor(Math.log2(target));
}

/** Skip the provably empty time before the first archived sample, including its rate support. */
export function availableHistory(range: Range, firstAtMs: number | null | undefined): Range | null {
    if (firstAtMs === null) return null;
    const start = firstAtMs === undefined ? range.start : Math.max(range.start, firstAtMs / 1000 - 6);
    return start < range.end ? { start, end: range.end } : null;
}

/** Following the next live samples refreshes an existing picture, rather than starting a new load. */
export function isLiveContinuation(previous: Range | null, next: Range, nowMs = Date.now()) {
    return !!previous && next.end * 1000 > nowMs - 6000
        && Math.abs((next.end - next.start) - (previous.end - previous.start)) < .001
        && next.start >= previous.start && next.start - previous.start <= 6;
}
