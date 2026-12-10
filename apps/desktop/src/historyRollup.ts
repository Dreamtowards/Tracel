import { invoke } from "@tauri-apps/api/core";
import type { Range } from "@tracel/timeline/model";
import type { GpuDisplayOptions } from "./gpuNames";
import type { HistoryFrame } from "./historyFrame";

type RollupKey = { startMs: number; endMs: number; budget: number; gpuDisplay: number };
type RollupFrame = Omit<HistoryFrame, "firstAtMs" | "lastAtMs" | "nextCursor">;

/** Only whole, closed calendar tiles are reusable across view and selection boundaries. */
export function historyRollupKey(tile: Range, range: Range, span: number, budget: number, options: GpuDisplayOptions, now = Date.now()): RollupKey | undefined {
    if (span <= 2 * 86400 || tile.start !== range.start || tile.end !== range.end || tile.end * 1000 + 6000 > now)
        return;
    return {
        startMs: tile.start * 1000,
        endMs: tile.end * 1000,
        budget,
        gpuDisplay: Number(options.simplifyGpuNames !== false) | (Number(options.showSoftwareGpus === true) << 1),
    };
}

export async function readHistoryRollup(key: RollupKey): Promise<RollupFrame | undefined> {
    try {
        const reply = await invoke<ArrayBuffer | number[]>("load_timeline_tile", { key });
        const bytes = reply instanceof ArrayBuffer ? reply : Uint8Array.from(reply).buffer;
        if (!bytes.byteLength) return;
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        const frame: RollupFrame = await new Response(stream).json();
        if (frame?.capture?.detailLevel === "aggregate" && frame.stats) return frame;
    } catch {
        // Unavailable or damaged derived data can always be rebuilt from the archive.
    }
}

let pendingWrites = 0;

export function saveHistoryRollup(key: RollupKey, frame: HistoryFrame) {
    if (frame.nextCursor === undefined || pendingWrites >= 2) return;
    const { capture, stats, firstActivity, lastActivity } = frame;
    const json = JSON.stringify({ capture, stats, firstActivity, lastActivity } satisfies RollupFrame);
    if (json.length > 768 * 1024) return;
    pendingWrites++;
    // Derived data is opportunistic, including when SQLite is busy with telemetry.
    void invoke("save_timeline_tile", { key, cursor: frame.nextCursor, frame: json })
        .catch(() => {}).finally(() => { pendingWrites--; });
}
