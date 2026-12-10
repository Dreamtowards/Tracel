import { createRecordedRangeCaptureBuilder, recordedRangeCapture } from "./recordedTimeline";
import { analyze } from "@tracel/timeline/analytics";
import { absoluteCapture, compactCapture } from "./historyProjection";
import type { ArchivePage } from "./native";
import type { GpuDisplayOptions } from "./gpuNames";
import type { Range } from "@tracel/timeline/model";
import { retainIntervals } from "./archiveSnapshot";

export const retainedHistoryTiles = 8;

export type HistoryFrameOptions = {
    now: number;
    budget: number;
    coarse: boolean;
    options: GpuDisplayOptions;
    analysisRange?: Range;
};

export type HistoryTileRead = { range: Range; afterId: number };
export type HistoryFrameRequest = HistoryFrameOptions & {
    pages: ArrayBuffer[];
    range: Range;
    tile?: HistoryTileRead;
};

/** A dense query may be split by the native response guard, with overlap for sample support. */
export function joinHistoryPages(pages: ArchivePage[]): ArchivePage {
    if (pages.length === 1) return pages[0];
    const observations = [...new Map(pages.flatMap(page => page.observations.map(row => [row.id, row] as const))).values()];
    function join<T extends { id: number; startMs: number; endMs: number }>(lists: (T[] | undefined)[]): T[] {
        return [...new Map(lists.flatMap(list => (list ?? []).map(interval =>
            [`${interval.id}:${interval.startMs}:${interval.endMs}`, interval] as const))).values()];
    }
    return {
        ...pages[pages.length - 1],
        firstAtMs: pages.find(page => page.firstAtMs != null)?.firstAtMs ?? null,
        nextCursor: pages.reduce((maximum, page) => Math.max(maximum, page.nextCursor), 0),
        observations,
        intervals: {
            apps: join(pages.map(page => page.intervals?.apps)),
            foreground: join(pages.map(page => page.intervals?.foreground)),
            media: join(pages.map(page => page.intervals?.media)),
            idle: join(pages.map(page => page.intervals?.idle)),
        },
    };
}

/** Each page is one authoritative numeric + state snapshot, including state-only updates. */
export function projectHistoryFrame(page: ArchivePage, range: Range, {
    now, budget, coarse, options, analysisRange = range,
}: HistoryFrameOptions, build = recordedRangeCapture, buildRange = range) {
    const raw = build({ startMs: Math.floor(buildRange.start * 1000), endMs: Math.ceil(buildRange.end * 1000) }, page.observations, now, page.intervals, options);
    const exact = absoluteCapture(raw, range), stats = analyze(exact, analysisRange);
    return { capture: coarse ? compactCapture(exact, budget) : exact, stats,
        firstActivity: exact.activity[0], lastActivity: exact.activity.at(-1), firstAtMs: page.firstAtMs, lastAtMs: page.lastAtMs };
}

export type HistoryFrame = Omit<ReturnType<typeof projectHistoryFrame>, "firstAtMs" | "lastAtMs"> & {
    firstAtMs?: number | null;
    lastAtMs?: number | null;
    nextCursor?: number;
};
export type HistoryFrameReply = { frame: HistoryFrame; retainedCursor?: number } | { retryFull: true };

/** Merge append-only rows while replacing the independently queried state snapshot. */
function mergeHistoryDelta(previous: ArchivePage, delta: ArchivePage) {
    const added = delta.observations.filter(row => row.id > previous.nextCursor);
    return {
        ...delta,
        observations: added.length ? [...previous.observations, ...added] : previous.observations,
        intervals: retainIntervals(previous.intervals, delta.intervals),
    };
}

/** Retain fixed hourly reads so a moving view never changes the meaning of a row cursor. */
export function createHistoryFrameCache() {
    const entries = new Map<string, { page: ArchivePage; build: ReturnType<typeof createRecordedRangeCaptureBuilder> }>();
    return (pages: ArchivePage[], range: Range, options: HistoryFrameOptions, tile?: HistoryTileRead): HistoryFrameReply => {
        if (!tile) {
            const page = joinHistoryPages(pages);
            return { frame: { ...projectHistoryFrame(page, range, options), nextCursor: pages.length === 1 ? page.nextCursor : undefined } };
        }

        const key = `${tile.range.start}:${tile.range.end}`;
        const previous = entries.get(key);
        if ((!pages.length || tile.afterId) && (!previous || previous.page.nextCursor !== tile.afterId)) return { retryFull: true };

        const delta = pages.length ? joinHistoryPages(pages) : undefined;
        const page = delta ? tile.afterId && previous ? mergeHistoryDelta(previous.page, delta) : delta : previous!.page;
        const intervals = page.intervals;
        // Split reads do not share a SQLite snapshot. They cannot establish a safe cursor.
        const retain = pages.length <= 1 && page.observations.length <= 5000 &&
            (!intervals || intervals.apps.length + intervals.foreground.length + intervals.idle.length + intervals.media.length <= 10000);
        const build = previous?.build ?? createRecordedRangeCaptureBuilder();
        entries.delete(key);
        if (retain) entries.set(key, { page, build });
        while (entries.size > retainedHistoryTiles) entries.delete(entries.keys().next().value!);

        const startMs = Math.floor(range.start * 1000), endMs = Math.ceil(range.end * 1000);
        const fullTile = range.start === tile.range.start && range.end === tile.range.end;
        // The future gutter in Live contains no observations. A stable right bound lets the
        // builder reproject only the changing tail while returning the same clipped picture.
        const liveTail = range.start === tile.range.start && options.now <= endMs &&
            page.observations.every(row => row.sample.capturedAtMs <= endMs);
        const projected = fullTile || liveTail ? projectHistoryFrame(page, range, options, build, tile.range)
            : projectHistoryFrame({ ...page, observations: page.observations.filter(row =>
                row.sample.capturedAtMs >= startMs - 6000 && row.sample.capturedAtMs < endMs + 6000) }, range, options);
        return { frame: projected, retainedCursor: retain ? page.nextCursor : undefined };
    };
}
