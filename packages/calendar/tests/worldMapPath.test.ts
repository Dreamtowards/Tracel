import assert from "node:assert/strict";
import test from "node:test";
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  MAX_LAT,
  MIN_LAT,
  WORLD_COUNTRY_PATHS,
  WORLD_MARITIME_PATH,
} from "../src/worldMapPath";

// Read the generated SVG rings so these tests cover the actual rendered geometry.
function contains(path: string, lon: number, lat: number): boolean {
  const x = ((lon + 180) / 360) * MAP_WIDTH;
  const y = ((MAX_LAT - lat) / (MAX_LAT - MIN_LAT)) * MAP_HEIGHT;
  let inside = false;

  for (const [, ring] of path.matchAll(/M([^Z]+)Z/g)) {
    const vertices = ring.split(" ").map(Number);
    let previous = vertices.length - 2;
    for (let current = 0; current < vertices.length; current += 2) {
      const x1 = vertices[previous];
      const y1 = vertices[previous + 1];
      const x2 = vertices[current];
      const y2 = vertices[current + 1];
      if ((y1 > y) !== (y2 > y) && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) {
        inside = !inside;
      }
      previous = current;
    }
  }

  return inside;
}

test("Taiwan is part of China's national geometry in the time-zone basemap", () => {
  assert.ok(contains(WORLD_COUNTRY_PATHS.CHN, 121.5654, 25.033), "Taipei");
  assert.ok(contains(WORLD_COUNTRY_PATHS.CHN, 120.95, 23.7), "central Taiwan");
  assert.ok(contains(WORLD_COUNTRY_PATHS.CHN, 123.47, 25.75), "Diaoyu Dao");
  assert.ok(!Object.hasOwn(WORLD_COUNTRY_PATHS, "TWN"));
});

test("China and India share the corrected southern Tibet boundary", () => {
  const points = [
    { name: "Tawang", lon: 91.866, lat: 27.587 },
    { name: "Itanagar", lon: 93.62, lat: 27.08 },
    { name: "Pasighat", lon: 95.33, lat: 28.07 },
    { name: "Aksai Chin", lon: 79.9, lat: 35.2 },
  ];
  for (const { name, lon, lat } of points) {
    assert.ok(contains(WORLD_COUNTRY_PATHS.CHN, lon, lat), name);
    assert.ok(!contains(WORLD_COUNTRY_PATHS.IND, lon, lat), name);
  }
  assert.ok(contains(WORLD_COUNTRY_PATHS.IND, 91.74, 26.14), "Guwahati");
  assert.ok(!contains(WORLD_COUNTRY_PATHS.CHN, 91.74, 26.14), "Guwahati");
});

test("the ten maritime line segments are drawn separately from China's land", () => {
  assert.equal([...WORLD_MARITIME_PATH.matchAll(/M/g)].length, 10);
  assert.ok(contains(WORLD_MARITIME_PATH, 122.65, 24.02), "segment east of Taiwan");
  assert.ok(!contains(WORLD_COUNTRY_PATHS.CHN, 122.65, 24.02));
});
