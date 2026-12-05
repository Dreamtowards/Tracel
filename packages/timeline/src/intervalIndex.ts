import type { Range } from "./model";

/** Search by start and prefix end, including long intervals which overlap later ones. */
export function intervalIndex<T extends Range>(intervals: T[]) {
  const items = intervals.every((item, index) => !index || intervals[index - 1].start <= item.start)
    ? intervals : [...intervals].sort((a, b) => a.start - b.start);
  let end = -Infinity;
  const ends = items.map(item => end = Math.max(end, item.end));
  function firstAfter(time: number) {
    let low = 0, high = ends.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (ends[middle] <= time) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  return {
    *between(range: Range) {
      for (let i = firstAfter(range.start); i < items.length && items[i].start < range.end; i++) {
        if (items[i].end > range.start) yield items[i];
      }
    },
    at(time: number) {
      for (let i = firstAfter(time); i < items.length && items[i].start <= time; i++) {
        if (items[i].end > time) return items[i];
      }
    },
  };
}
