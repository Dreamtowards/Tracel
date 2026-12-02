type Glyph =
  | "play"
  | "pause"
  | "previous"
  | "next"
  | "volume"
  | "muted"
  | "music"
  | "lyrics"
  | "islandLyrics"
  | "mic"
  | "pin"
  | "gear"
  | "tray"
  | "clipboard"
  | "folder"
  | "copy"
  | "check"
  | "plus"
  | "close";

const LYRICS_BUBBLE_PATH =
  "M6 3.5h12A3.5 3.5 0 0 1 21.5 7v7.5A3.5 3.5 0 0 1 18 18h-7.6l-3.5 2.95c-.45.37-1.1.05-1.1-.53V18A3.3 3.5 0 0 1 2.5 14.5V7A3.5 3.5 0 0 1 6 3.5Z";

function quoteMarkPath(cx: number) {
  return (
    `M${cx} 7.9` +
    `C${cx + 1.05} 7.9,${cx + 1.75} 8.6,${cx + 1.75} 9.65` +
    `C${cx + 1.75} 11.45,${cx + 0.75} 12.95,${cx - 0.65} 13.45` +
    `C${cx - 1.15} 13.6,${cx - 1.45} 12.95,${cx - 1.0} 12.55` +
    `C${cx - 0.35} 12.05,${cx + 0.05} 11.6,${cx + 0.15} 11.2` +
    `C${cx - 1.0} 11.15,${cx - 1.75} 10.45,${cx - 1.75} 9.55` +
    `C${cx - 1.75} 8.6,${cx - 0.95} 7.9,${cx} 7.9Z`
  );
}

const LYRICS_QUOTES_PATH = `${quoteMarkPath(9.5)} ${quoteMarkPath(14.7)}`;

const ISLAND_PILL_PATH =
  "M7.5 6.5h9a5.5 5.5 0 0 1 0 11h-9a5.5 5.5 0 0 1 0-11Z";
const ISLAND_PILL_DOT_PATH = "M6.8 10.3a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4Z";
const ISLAND_PILL_BAR_PATH =
  "M11.2 10.9h6.6a1.1 1.1 0 0 1 0 2.2h-6.6a1.1 1.1 0 0 1 0-2.2Z";

const PIN_BODY_PATH =
  "M8.35 3.75h7.3a1.15 1.15 0 0 1 0 2.3l-1.3.4v4.1c0 1.2 2.3 2.1 2.8 3.2a.9.9 0 0 1-.83 1.2H7.68a.9.9 0 0 1-.83-1.2c.5-1.1 2.8-2 2.8-3.2V6.45l-1.3-.4a1.15 1.15 0 0 1 0-2.3Z";

const GEAR_OUTER_PATH = smoothGearPath();
const GEAR_HOLE_PATH = "M15.1 12a3.1 3.1 0 1 0-6.2 0 3.1 3.1 0 1 0 6.2 0Z";

function smoothGearPath() {
  const pts: [number, number][] = [];
  const profile: [number, number][] = [
    [-18, 7.35],
    [-13.2, 7.55],
    [-8.8, 9.75],
    [8.8, 9.75],
    [13.2, 7.55],
    [18, 7.35],
  ];
  for (let lobe = 0; lobe < 8; lobe++) {
    const base = lobe * 45 - 90;
    for (const [offset, radius] of profile) {
      const rad = ((base + offset) * Math.PI) / 180;
      pts.push([12 + Math.cos(rad) * radius, 12 + Math.sin(rad) * radius]);
    }
  }
  const n = pts.length;
  const mid = (a: [number, number], b: [number, number]) =>
    `${((a[0] + b[0]) / 2).toFixed(2)},${((a[1] + b[1]) / 2).toFixed(2)}`;
  const start = mid(pts[n - 1], pts[0]);
  const segments = pts.map(
    (p, i) => `Q${p[0].toFixed(2)},${p[1].toFixed(2)} ${mid(p, pts[(i + 1) % n])}`,
  );
  return `M${start} ${segments.join(" ")}Z`;
}

// Filled silhouettes, drawn on a shared 24px grid.
const paths: Partial<Record<Glyph, string>> = {
  play: "M7 4.7c0-1.1 1.2-1.8 2.1-1.2l12 7.3c.9.5.9 1.9 0 2.4l-12 7.3C8.2 21.1 7 20.4 7 19.3Z",
  volume:
    "M3 9h4l5-4c.7-.5 1-.2 1 .6v12.8c0 .8-.3 1.1-1 .6l-5-4H3c-.6 0-1-.4-1-1v-4c0-.6.4-1 1-1ZM16 8a.9.9 0 0 1 1.3 0 5.7 5.7 0 0 1 0 8 .9.9 0 0 1-1.3-1.3 3.9 3.9 0 0 0 0-5.4.9.9 0 0 1 0-1.3Zm3-3a.9.9 0 0 1 1.3 0 10 10 0 0 1 0 14 .9.9 0 0 1-1.3-1.3 8.2 8.2 0 0 0 0-11.4.9.9 0 0 1 0-1.3Z",
  muted:
    "M3 9h4l5-4c.7-.5 1-.2 1 .6v12.8c0 .8-.3 1.1-1 .6l-5-4H3c-.6 0-1-.4-1-1v-4c0-.6.4-1 1-1Zm13.2-.2a1 1 0 0 1 1.4 0l1.4 1.4 1.4-1.4a1 1 0 0 1 1.4 1.4L20.4 12l1.4 1.4a1 1 0 0 1-1.4 1.4L19 13.4l-1.4 1.4a1 1 0 0 1-1.4-1.4l1.4-1.4-1.4-1.4a1 1 0 0 1 0-1.4Z",
  music:
    "M9 5 21 2v14c0 2-1.8 3.5-4 3.5-1.7 0-3-1-3-2.5s1.7-3 4-3h1V7L11 9v10c0 2-1.8 3.5-4 3.5-1.7 0-3-1-3-2.5s1.7-3 4-3h1Z",
};

function renderGlyph(name: Glyph, filled: boolean) {
  switch (name) {
    case "pause":
      return (
        <>
          <rect x="6.5" y="4.5" width="3.5" height="15" rx="1.6" />
          <rect x="14" y="4.5" width="3.5" height="15" rx="1.6" />
        </>
      );
    case "previous":
      return (
        <>
          <rect x="3" y="5" width="2.8" height="14" rx="1.4" />
          <path d="M20 4.8c1-.6 2 .1 2 1.2v12c0 1.1-1 1.8-2 1.2l-10-6c-.9-.5-.9-1.9 0-2.4Z" />
        </>
      );
    case "next":
      return (
        <>
          <rect x="18.2" y="5" width="2.8" height="14" rx="1.4" />
          <path d="M4 4.8C3 4.2 2 4.9 2 6v12c0 1.1 1 1.8 2 1.2l10-6c.9-.5.9-1.9 0-2.4Z" />
        </>
      );
    case "lyrics":
      return filled ? (
        <path
          d={`${LYRICS_BUBBLE_PATH} ${LYRICS_QUOTES_PATH}`}
          fill="currentColor"
          fillRule="evenodd"
        />
      ) : (
        <>
          <path
            d={LYRICS_BUBBLE_PATH}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinejoin="round"
          />
          <path d={LYRICS_QUOTES_PATH} fill="currentColor" stroke="none" />
        </>
      );
    case "islandLyrics":
      return filled ? (
        <path
          d={`${ISLAND_PILL_PATH} ${ISLAND_PILL_DOT_PATH} ${ISLAND_PILL_BAR_PATH}`}
          fill="currentColor"
          fillRule="evenodd"
        />
      ) : (
        <>
          <rect
            x="2"
            y="6.5"
            width="20"
            height="11"
            rx="5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.65}
          />
          <circle cx="6.8" cy="12" r="1.6" fill="currentColor" stroke="none" />
          <rect
            x="10.1"
            y="10.95"
            width="8.8"
            height="2.1"
            rx="1.05"
            fill="currentColor"
            stroke="none"
          />
        </>
      );
    case "mic":
      return (
        <>
          <rect
            x="9"
            y="2.75"
            width="6"
            height="11"
            rx="3"
            fill={filled ? "currentColor" : "none"}
            stroke={filled ? "none" : "currentColor"}
            strokeWidth={1.65}
          />
          <path
            d="M5.75 10.75a6.25 6.25 0 0 0 12.5 0M12 17v3.6M8.75 20.6h6.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case "pin":
      return (
        <g>
          <path
            d={PIN_BODY_PATH}
            fill={filled ? "currentColor" : "none"}
            stroke={filled ? "none" : "currentColor"}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12 14.95v5.55"
            fill="none"
            stroke="currentColor"
            strokeWidth={filled ? 1.75 : 1.6}
            strokeLinecap="round"
          />
        </g>
      );
    case "gear":
      return filled ? (
        <path
          d={`${GEAR_OUTER_PATH} ${GEAR_HOLE_PATH}`}
          fill="currentColor"
          fillRule="evenodd"
        />
      ) : (
        <path
          d={`${GEAR_OUTER_PATH} ${GEAR_HOLE_PATH}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
      );
    case "tray":
      return (
        <>
          <path
            d="M4.2 13.5v3.2A2.8 2.8 0 0 0 7 19.5h10a2.8 2.8 0 0 0 2.8-2.8v-3.2M4.4 13.5h3.9l1.2 1.9a3 3 0 0 0 5 0l1.2-1.9h3.9"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12 4.2v7.2m0 0-2.6-2.5m2.6 2.5 2.6-2.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case "clipboard":
      return (
        <>
          <rect
            x="5.2"
            y="4.6"
            width="13.6"
            height="16.4"
            rx="2.6"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
          />
          <rect
            x="8.7"
            y="2.7"
            width="6.6"
            height="3.2"
            rx="1.3"
            fill="currentColor"
            stroke="none"
          />
          <path
            d="M8.5 10.6h7M8.5 14.3h5"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.55}
            strokeLinecap="round"
          />
        </>
      );
    case "folder":
      return (
        <path
          d="M3.5 6.8A2.3 2.3 0 0 1 5.8 4.5h3.5c.7 0 1.35.33 1.78.88l.84 1.12H18.2a2.3 2.3 0 0 1 2.3 2.3v8.4a2.3 2.3 0 0 1-2.3 2.3H5.8a2.3 2.3 0 0 1-2.3-2.3V6.8Z"
          fill={filled ? "currentColor" : "none"}
          stroke={filled ? "none" : "currentColor"}
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
      );
    case "copy":
      return (
        <>
          <rect
            x="8.5"
            y="8.5"
            width="11"
            height="12"
            rx="2.2"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.65}
          />
          <path
            d="M6.3 15.5H5.8a2.1 2.1 0 0 1-2.1-2.1V5.6a2.1 2.1 0 0 1 2.1-2.1h6.8a2.1 2.1 0 0 1 2.1 2.1v.6"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinecap="round"
          />
        </>
      );
    case "check":
      return (
        <path
          d="M5.5 12.6 9.8 16.9 18.5 7.6"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "plus":
      return (
        <path
          d="M12 5.5v13M5.5 12h13"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.9}
          strokeLinecap="round"
        />
      );
    case "close":
      return (
        <path
          d="M7 7 17 17M17 7 7 17"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.9}
          strokeLinecap="round"
        />
      );
    default:
      return <path d={paths[name] ?? ""} fillRule="evenodd" />;
  }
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
      {renderGlyph(name, filled)}
    </svg>
  );
}
