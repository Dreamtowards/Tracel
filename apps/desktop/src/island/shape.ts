export type Attachment = "top" | "bottom" | "left" | "right";

const CIRCLE_KAPPA = 0.55228475;

type Cubic = {
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  x: number;
  y: number;
};

type Segment = { kind: "line"; x: number; y: number } | ({ kind: "cubic" } & Cubic);

function canonicalSegments(width: number, height: number, edge: Attachment) {
  const sideways = edge === "left" || edge === "right";
  const w = sideways ? height : width;
  const h = sideways ? width : height;
  // Side-attached compact capsules are ~40px tall; adding top/bottom shoulders
  // there pinches the bar down to ~30px and clips clock/widget rows.
  const s = sideways && w < 64 ? 0 : Math.min(12, w / 8, h / 4);
  const r = Math.min(24, h / 2, (w - s * 2) / 2);
  const k = CIRCLE_KAPPA;
  const segments: Segment[] = [];

  if (s > 0) {
    segments.push({
      kind: "cubic",
      c1x: w - k * s,
      c1y: 0,
      c2x: w - s,
      c2y: (1 - k) * s,
      x: w - s,
      y: s,
    });
  }
  if (h - r > s) {
    segments.push({ kind: "line", x: w - s, y: h - r });
  }
  segments.push({
    kind: "cubic",
    c1x: w - s,
    c1y: h - (1 - k) * r,
    c2x: w - s - (1 - k) * r,
    c2y: h,
    x: w - s - r,
    y: h,
  });
  if (s + r < w - s - r) {
    segments.push({ kind: "line", x: s + r, y: h });
  }
  segments.push({
    kind: "cubic",
    c1x: s + (1 - k) * r,
    c1y: h,
    c2x: s,
    c2y: h - (1 - k) * r,
    x: s,
    y: h - r,
  });
  if (s > 0) {
    if (s < h - r) {
      segments.push({ kind: "line", x: s, y: s });
    }
    segments.push({
      kind: "cubic",
      c1x: s,
      c1y: (1 - k) * s,
      c2x: k * s,
      c2y: 0,
      x: 0,
      y: 0,
    });
  } else {
    segments.push({ kind: "line", x: 0, y: 0 });
  }

  const mapPoint = (x: number, y: number): [number, number] => {
    const [mx, my] =
      edge === "bottom"
        ? [x, height - y]
        : edge === "left"
          ? [y, x]
          : edge === "right"
            ? [width - y, x]
            : [x, y];
    return [Math.max(0, Math.min(width, mx)), Math.max(0, Math.min(height, my))];
  };

  return { w, h, segments, mapPoint };
}

// The same sampled outline is used for CSS clipping and the Windows hit region.
// Concave shoulders join the display edge smoothly; the two free corners remain convex.
export function notchOutline(
  width: number,
  height: number,
  edge: Attachment,
): [number, number][] {
  const { w, segments, mapPoint } = canonicalSegments(width, height, edge);
  const points: [number, number][] = [
    mapPoint(0, 0),
    mapPoint(w, 0),
  ];
  let cx = w;
  let cy = 0;

  for (const seg of segments) {
    if (seg.kind === "line") {
      points.push(mapPoint(seg.x, seg.y));
      cx = seg.x;
      cy = seg.y;
      continue;
    }
    const sx = cx;
    const sy = cy;
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      const u = 1 - t;
      const px =
        u * u * u * sx +
        3 * u * u * t * seg.c1x +
        3 * u * t * t * seg.c2x +
        t * t * t * seg.x;
      const py =
        u * u * u * sy +
        3 * u * u * t * seg.c1y +
        3 * u * t * t * seg.c2y +
        t * t * t * seg.y;
      points.push(mapPoint(px, py));
    }
    cx = seg.x;
    cy = seg.y;
  }

  return points;
}

// Open contour SVG path along only the free sides so attached display edges render borderless.
export function notchBorderPath(
  width: number,
  height: number,
  edge: Attachment,
): string {
  const { w, segments, mapPoint } = canonicalSegments(width, height, edge);
  const fmt = (p: [number, number]) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
  const commands = [`M ${fmt(mapPoint(w, 0))}`];
  for (const seg of segments) {
    if (seg.kind === "line") {
      commands.push(`L ${fmt(mapPoint(seg.x, seg.y))}`);
    } else {
      const p1 = fmt(mapPoint(seg.c1x, seg.c1y));
      const p2 = fmt(mapPoint(seg.c2x, seg.c2y));
      const p3 = fmt(mapPoint(seg.x, seg.y));
      commands.push(`C ${p1}, ${p2}, ${p3}`);
    }
  }
  return commands.join(" ");
}
