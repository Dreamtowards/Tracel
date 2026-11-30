export type Attachment = "top" | "bottom" | "left" | "right";

// The same sampled outline is used for CSS clipping and the Windows hit region.
// Concave shoulders join the display edge; the two free corners remain convex.
export function notchOutline(
  width: number,
  height: number,
  edge: Attachment,
): [number, number][] {
  const sideways = edge === "left" || edge === "right";
  const w = sideways ? height : width,
    h = sideways ? width : height;
  const s = Math.min(12, w / 8, h / 4),
    r = Math.min(24, h / 2, (w - s * 2) / 2);
  const points: [number, number][] = [
    [0, 0],
    [w, 0],
  ];
  const curve = (cx: number, cy: number, x: number, y: number) => {
    const [sx, sy] = points[points.length - 1];
    for (let i = 1; i <= 12; i++) {
      const t = i / 12,
        u = 1 - t;
      points.push([
        u * u * sx + 2 * u * t * cx + t * t * x,
        u * u * sy + 2 * u * t * cy + t * t * y,
      ]);
    }
  };
  curve(w - s, 0, w - s, s);
  points.push([w - s, h - r]);
  curve(w - s, h, w - s - r, h);
  points.push([s + r, h]);
  curve(s, h, s, h - r);
  points.push([s, s]);
  curve(s, 0, 0, 0);
  return points.map(([x, y]) =>
    edge === "bottom"
      ? [x, height - y]
      : edge === "left"
        ? [y, x]
        : edge === "right"
          ? [width - y, x]
          : [x, y],
  );
}
