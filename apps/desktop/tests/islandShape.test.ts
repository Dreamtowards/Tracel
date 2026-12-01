import { test } from "node:test";
import assert from "node:assert/strict";
import { notchOutline, type Attachment } from "../src/island/shape";
import { parsePreferences } from "../src/island/model";

test("notch outline stays within its window at all edges and supported sizes", () => {
  for (const [width, height] of [
    [104, 48],
    [340, 260],
    [800, 600],
  ]) {
    for (const edge of ["top", "bottom", "left", "right"] as Attachment[]) {
      const points = notchOutline(width, height, edge);
      assert(points.length >= 3 && points.length <= 128);
      assert(
        points.every(([x, y]) => x >= 0 && y >= 0 && x <= width && y <= height),
      );
      assert.deepEqual(points[0], points.at(-1));
      // The attached edge spans the whole shape; free corners are inset.
      const touching = points.filter(([x, y]) =>
        edge === "top"
          ? y === 0
          : edge === "bottom"
            ? y === height
            : edge === "left"
              ? x === 0
              : x === width,
      );
      assert(touching.length >= 2);
    }
  }
});

test("legacy adjustable padding migrates to the fixed island inset", () => {
  for (const padding of [undefined, 0, 18, 22, 26, 999, "24"])
    assert.equal(parsePreferences(JSON.stringify({ padding })).padding, 18);
});
