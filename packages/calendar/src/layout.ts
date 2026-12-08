import type { DayTimedSegment } from "./time";

export interface PositionedSegment extends DayTimedSegment {
  col: number;
  totalCols: number;
  leftPct: number;
  widthPct: number;
}

/**
 * Assigns Google-Calendar-style cascading columns to timed segments within a single day:
 * earlier/longer events sit in earlier columns and extend slightly beneath later columns
 * when space permits, while non-overlapping columns expand to fill free space.
 */
export function layoutDaySegments(segments: readonly DayTimedSegment[], minimumMinutes = 0): PositionedSegment[] {
  if (segments.length === 0) return [];
  const occupiedStart = (seg: DayTimedSegment) => Math.min(seg.startMinute, 1440 - minimumMinutes);
  const occupiedEnd = (seg: DayTimedSegment) => Math.max(seg.endMinute, occupiedStart(seg) + minimumMinutes);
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
      let colSpan = 1;
      while (item.col + colSpan < totalCols) {
        const checkCol = item.col + colSpan;
        const blocked = cluster.some(
          (other) =>
            other.col === checkCol &&
            occupiedStart(other.seg) < occupiedEnd(item.seg) &&
            occupiedEnd(other.seg) > occupiedStart(item.seg),
        );
        if (blocked) break;
        colSpan += 1;
      }

      const leftPct =
        totalCols === 1
          ? 0
          : totalCols === 2
            ? item.col === 0
              ? 0
              : 40
            : item.col === 0
              ? 0
              : (item.col / totalCols) * 72;

      let widthPct: number;
      if (item.col + colSpan >= totalCols) {
        widthPct = 100 - leftPct;
      } else {
        const nextCol = item.col + colSpan;
        const hasSameStartBlocker = cluster.some(
          (other) =>
            other.col >= nextCol &&
            occupiedStart(other.seg) === occupiedStart(item.seg) &&
            occupiedEnd(other.seg) > occupiedStart(item.seg),
        );
        if (hasSameStartBlocker) {
          widthPct = (colSpan / totalCols) * 100;
        } else {
          widthPct = Math.min(100 - leftPct, Math.max(55, 88 - leftPct * 0.25));
        }
      }

      out.push({
        ...item.seg,
        col: item.col,
        totalCols,
        leftPct,
        widthPct,
      });
    }
    cluster = [];
    clusterCols = [];
    clusterMaxEnd = -1;
  };

  for (const seg of sorted) {
    const occupiedFrom = occupiedStart(seg);
    if (cluster.length > 0 && occupiedFrom >= clusterMaxEnd) {
      flushCluster();
    }
    let col = clusterCols.findIndex((endMin) => endMin <= occupiedFrom);
    const occupiedUntil = occupiedEnd(seg);
    if (col === -1) {
      col = clusterCols.length;
      clusterCols.push(occupiedUntil);
    } else {
      clusterCols[col] = occupiedUntil;
    }
    clusterMaxEnd = Math.max(clusterMaxEnd, occupiedUntil);
    cluster.push({ seg, col });
  }
  flushCluster();
  return out;
}
