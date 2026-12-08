import assert from "node:assert/strict";
import test from "node:test";
import { layoutDaySegments } from "../src/layout";
import type { ExpandedEventInstance } from "../src/model";
import type { DayTimedSegment } from "../src/time";

function seg(id: string, startMinute: number, endMinute: number): DayTimedSegment {
  return {
    instance: { instanceKey: id } as ExpandedEventInstance,
    dateKey: "2026-12-03",
    startMinute,
    endMinute,
    isStartSegment: true,
    isEndSegment: true,
  };
}

test("layoutDaySegments places overlapping events side-by-side and non-overlapping at full width", () => {
  const positioned = layoutDaySegments([
    seg("a", 540, 660),
    seg("b", 570, 630),
    seg("c", 600, 690),
    seg("d", 720, 780),
  ]);
  assert.equal(positioned.length, 4);
  const byId = new Map(positioned.map((p) => [p.instance.instanceKey, p]));
  assert.equal(byId.get("a")!.totalCols, 3);
  assert.equal(byId.get("a")!.col, 0);
  assert.equal(byId.get("b")!.col, 1);
  assert.equal(byId.get("c")!.col, 2);
  assert.equal(byId.get("d")!.totalCols, 1);
  assert.equal(byId.get("d")!.col, 0);
  assert.equal(byId.get("d")!.leftPct, 0);
  assert.equal(byId.get("d")!.widthPct, 100);
  // Earlier columns overlap slightly beneath later columns, while the last column reaches 100%
  assert.ok(byId.get("a")!.widthPct >= 80);
  assert.equal(byId.get("c")!.leftPct + byId.get("c")!.widthPct, 100);
});

test("minimum card height leaves adjacent short events selectable without changing their times", () => {
  const positioned = layoutDaySegments([
    seg("before-midnight", 1435, 1436),
    seg("last-minute", 1439, 1440),
  ], 4);
  assert.deepEqual(positioned.map(({ col, startMinute, endMinute }) => [col, startMinute, endMinute]), [
    [0, 1435, 1436],
    [1, 1439, 1440],
  ]);
});
