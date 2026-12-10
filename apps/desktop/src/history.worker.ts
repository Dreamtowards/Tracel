import { createHistoryFrameCache, type HistoryFrameRequest } from "./historyFrame";
import type { ArchivePage } from "./native";

const project = createHistoryFrameCache();
self.onmessage = async (event: MessageEvent<HistoryFrameRequest & { id: number }>) => {
    const { id, pages, range, tile, ...options } = event.data;
    try {
        const decoded: ArchivePage[] = [];
        for (const bytes of pages) {
            const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
            decoded.push(await new Response(stream).json() as ArchivePage);
        }
        self.postMessage({ id, result: project(decoded, range, options, tile) });
    }
    catch (error) {
        self.postMessage({ id, error: String(error) });
    }
};
