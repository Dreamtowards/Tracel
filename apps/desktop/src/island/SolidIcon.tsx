type Glyph =
  | "play"
  | "pause"
  | "previous"
  | "next"
  | "volume"
  | "muted"
  | "music"
  | "lyrics"
  | "pin"
  | "gear";

// Filled silhouettes, drawn on a shared 24px grid.
const paths: Record<Glyph, string> = {
  play: "M7 4.7c0-1.1 1.2-1.8 2.1-1.2l12 7.3c.9.5.9 1.9 0 2.4l-12 7.3C8.2 21.1 7 20.4 7 19.3Z",
  pause: "M6 4h4v16H6zM14 4h4v16h-4z",
  previous:
    "M3 5h3v14H3zM20 4.8c1-.6 2 .1 2 1.2v12c0 1.1-1 1.8-2 1.2l-10-6c-.9-.5-.9-1.9 0-2.4Z",
  next: "M18 5h3v14h-3zM4 4.8C3 4.2 2 4.9 2 6v12c0 1.1 1 1.8 2 1.2l10-6c.9-.5.9-1.9 0-2.4Z",
  volume:
    "M3 9h4l5-4c.7-.5 1-.2 1 .6v12.8c0 .8-.3 1.1-1 .6l-5-4H3c-.6 0-1-.4-1-1v-4c0-.6.4-1 1-1ZM16 8a.9.9 0 0 1 1.3 0 5.7 5.7 0 0 1 0 8 .9.9 0 0 1-1.3-1.3 3.9 3.9 0 0 0 0-5.4.9.9 0 0 1 0-1.3Zm3-3a.9.9 0 0 1 1.3 0 10 10 0 0 1 0 14 .9.9 0 0 1-1.3-1.3 8.2 8.2 0 0 0 0-11.4.9.9 0 0 1 0-1.3Z",
  muted:
    "M3 9h4l5-4c.7-.5 1-.2 1 .6v12.8c0 .8-.3 1.1-1 .6l-5-4H3c-.6 0-1-.4-1-1v-4c0-.6.4-1 1-1Zm13.2-.2a1 1 0 0 1 1.4 0l1.4 1.4 1.4-1.4a1 1 0 0 1 1.4 1.4L20.4 12l1.4 1.4a1 1 0 0 1-1.4 1.4L19 13.4l-1.4 1.4a1 1 0 0 1-1.4-1.4l1.4-1.4-1.4-1.4a1 1 0 0 1 0-1.4Z",
  music:
    "M9 5 21 2v14c0 2-1.8 3.5-4 3.5-1.7 0-3-1-3-2.5s1.7-3 4-3h1V7L11 9v10c0 2-1.8 3.5-4 3.5-1.7 0-3-1-3-2.5s1.7-3 4-3h1Z",
  lyrics:
    "M5 3h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-7l-6 4v-4H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm1 4v2h12V7Zm0 4v2h12v-2Zm0 4v2h7v-2Z",
  pin: "M8 2h8v2l-1 1v5l4 4v2h-6v5l-1 2-1-2v-5H5v-2l4-4V5L8 4Z",
  gear: gearPath(),
};

function gearPath() {
  const points = Array.from({ length: 8 }, (_, tooth) =>
    [
      [-22.5, 7.8],
      [-14, 7.8],
      [-9, 10.5],
      [9, 10.5],
      [14, 7.8],
      [22.5, 7.8],
    ]
      .map(([offset, radius]) => {
        const angle = ((tooth * 45 + offset) * Math.PI) / 180;
        return `${12 + Math.cos(angle) * radius},${12 + Math.sin(angle) * radius}`;
      })
      .join(" L"),
  ).join(" L");
  return `M${points}Z M15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 1 0 7 0Z`;
}

export default function SolidIcon({
  name,
  size = 20,
  filled = true,
}: {
  name: Glyph;
  size?: number;
  filled?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth={1.6}
      strokeLinejoin="round"
      aria-hidden="true"
      data-glyph={name}
    >
      <path d={paths[name]} fillRule="evenodd" />
    </svg>
  );
}
