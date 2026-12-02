import { test } from "node:test";
import assert from "node:assert/strict";
import {
  notchBorderPath,
  notchOutline,
  type Attachment,
} from "../src/island/shape";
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
      const borderPath = notchBorderPath(width, height, edge);
      assert(borderPath.startsWith("M "));
      assert(!borderPath.includes("Z"));
    }
  }
});

test("top/bottom notch curves remain left-right symmetric and compact side docks avoid height pinch", () => {
  const top = notchOutline(240, 40, "top");
  for (let i = 1; i < top.length; i++) {
    const mirror = top[top.length - i];
    assert(Math.abs(top[i][0] + mirror[0] - 240) < 1e-6);
    assert(Math.abs(top[i][1] - mirror[1]) < 1e-6);
  }
  const leftCompact = notchOutline(180, 40, "left");
  assert(leftCompact.some(([x, y]) => x === 0 && y === 0));
  assert(leftCompact.some(([x, y]) => x === 0 && y === 40));
  // Compact left-docked capsule stays 40px tall along its straight body instead of pinching to 30px.
  assert(leftCompact.some(([x, y]) => x === 160 && y === 0));
  assert(leftCompact.some(([x, y]) => x === 160 && y === 40));
});

test("legacy adjustable padding migrates to the fixed island inset", () => {
  for (const padding of [undefined, 0, 18, 22, 26, 999, "24"])
    assert.equal(parsePreferences(JSON.stringify({ padding })).padding, 18);
});
