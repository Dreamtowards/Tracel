import type { DayTimedSegment } from "./time";

export interface PositionedSegment extends DayTimedSegment {
  col: number;
  totalCols: number;
}

/**
 * Assigns non-overlapping side-by-side columns to timed segments within a single day.
 */
export function layoutDaySegments(segments: readonly DayTimedSegment[]): PositionedSegment[] {
  if (segments.length === 0) return [];
  const sorted = [...segments].sort((a, b) => {
    if (a.startMinute !== b.startMinute) return a.startMinute - b.startMinute;
    const durA = a.endMinute - a.startMinute;
    const durB = b.endMinute - b.startMinute;
    return durB - durA;
  });

  const out: PositionedSegment[] = [];
  let cluster: Array<{ seg: DayTimedSegment; col: number }> = [];
  let clusterCols: number[] = []; // endMinute per column in current cluster
  let clusterMaxEnd = -1;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const totalCols = Math.max(1, clusterCols.length);
    for (const item of cluster) {
      out.push({
        ...item.seg,
        col: item.col,
        totalCols,
      });
    }
    cluster = [];
    clusterCols = [];
    clusterMaxEnd = -1;
  };

  for (const seg of sorted) {
    if (cluster.length > 0 && seg.startMinute >= clusterMaxEnd) {
      flushCluster();
    }
    let col = clusterCols.findIndex((endMin) => endMin <= seg.startMinute);
    if (col === -1) {
      col = clusterCols.length;
      clusterCols.push(seg.endMinute);
    } else {
      clusterCols[col] = seg.endMinute;
    }
    clusterMaxEnd = Math.max(clusterMaxEnd, seg.endMinute);
    cluster.push({ seg, col });
  }
  flushCluster();
  return out;
}
