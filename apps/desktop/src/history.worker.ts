import { joinHistoryPages, projectHistoryFrame } from "./historyFrame";
import type { ArchivePage } from "./native";
import type { GpuDisplayOptions } from "./gpuNames";
import type { Range } from "@tracel/timeline/model";
self.onmessage = async (event: MessageEvent<{
    id: number;
    pages: ArrayBuffer[];
    range: Range;
    analysisRange?: Range;
    now: number;
    budget: number;
    coarse: boolean;
    options: GpuDisplayOptions;
}>) => {
    const { id, pages, range, analysisRange, now, budget, coarse, options } = event.data;
    try {
        const decoded: ArchivePage[] = [];
        for (const bytes of pages) {
            const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
            decoded.push(await new Response(stream).json() as ArchivePage);
        }
        self.postMessage({ id, result: projectHistoryFrame(joinHistoryPages(decoded), range, { now, budget, coarse, options, analysisRange }) });
    }
    catch (error) {
        self.postMessage({ id, error: String(error) });
    }
};
