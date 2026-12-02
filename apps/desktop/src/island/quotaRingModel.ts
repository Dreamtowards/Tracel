import type { QuotaStatus } from "@tracel/quota/local";

export type QuotaRingBrand =
  | "codex"
  | "cursor"
  | "antigravity"
  | "antigravity-claude"
  | "qoder"
  | "opencode-go"
  | "generic";

export interface QuotaRingTrack {
  id: string;
  label: string;
  fullName: string;
  remaining: number;
  color: string;
  resetsAt: number | null;
  stale: boolean;
}

export interface QuotaRingCard {
  key: string;
  provider: string;
  brand: QuotaRingBrand;
  title: string;
  subtitle?: string;
  accountName: string;
  stale: boolean;
  rings: QuotaRingTrack[];
  resetsAt: number | null;
}

type RawWindow = {
  id: string;
  name: string;
  remaining: number;
  resetsAt: number | null;
  cycleMs?: number;
  cadence?: string;
};

const CODEX_COLORS = ["#bf5af2", "#818cf8", "#c084fc"];
const CURSOR_COLORS = ["#0a84ff", "#30d158", "#64d2ff"];
const ANTIGRAVITY_COLORS = ["#3186ff", "#34c759", "#ffd60a"];
const CLAUDE_COLORS = ["#ff8a5b", "#ffd60a", "#ff6482"];
const OPENCODE_COLORS = ["#0a84ff", "#30d158", "#bf5af2"];
const QODER_COLORS = ["#34c759", "#64d2ff", "#ffd60a"];

export function ringToneColor(remaining: number, baseColor: string): string {
  if (!Number.isFinite(remaining)) return baseColor;
  if (remaining <= 5) return "#ff453a";
  if (remaining <= 15) return "#ff9f0a";
  return baseColor;
}

function durationRank(w: RawWindow): number {
  if (w.cadence === "fiveHours") return 1;
  if (w.cadence === "daily") return 2;
  if (w.cadence === "weekly") return 3;
  if (w.cadence === "monthly" || w.cadence === "thirtyDays") return 4;
  if (typeof w.cycleMs === "number" && Number.isFinite(w.cycleMs)) {
    if (w.cycleMs <= 6 * 3_600_000) return 1;
    if (w.cycleMs <= 36 * 3_600_000) return 2;
    if (w.cycleMs <= 8 * 86_400_000) return 3;
    return 4;
  }
  const text = `${w.id} ${w.name}`;
  if (/5\s*小时|(?:\b(?:5|five)[\s-]*(?:h(?:ours?)?|hr)\b)/i.test(text))
    return 1;
  if (/每日|(?:\bdaily\b|\b24[\s-]*h(?:ours?)?\b)/i.test(text)) return 2;
  if (/每周|(?:\bweekly\b|\b7[\s-]*days?\b)/i.test(text)) return 3;
  if (/每月|(?:\bmonthly\b|\b30[\s-]*days?\b)/i.test(text)) return 4;
  return 5;
}

function shortenCadenceLabel(w: RawWindow, stripPrefix?: RegExp): string {
  const rank = durationRank(w);
  if (rank === 1) return "5小时";
  if (rank === 2) return "每日";
  if (rank === 3) return "每周";
  if (rank === 4) return "每月";
  const cleaned = stripPrefix ? w.name.replace(stripPrefix, "").trim() : w.name.trim();
  const dotPart = cleaned.includes("·") ? cleaned.split("·").pop()!.trim() : cleaned;
  return dotPart || w.name;
}

function cursorTrackRank(w: RawWindow): number {
  const text = `${w.id} ${w.name}`.toLowerCase();
  if (text.includes("total") || text.includes("总额")) return 0;
  if (text.includes("auto")) return 1;
  if (text.includes("api")) return 2;
  return 3;
}

function cursorTrackLabel(w: RawWindow): string {
  const rank = cursorTrackRank(w);
  if (rank === 0) return "总额";
  if (rank === 1) return "Auto";
  if (rank === 2) return "API";
  return w.name;
}

function qoderTrackRank(w: RawWindow): number {
  if (w.id === "userQuota") return 0;
  if (w.id === "addOnQuota") return 1;
  if (w.id === "orgResourcePackage") return 2;
  return 3;
}

function qoderTrackLabel(w: RawWindow): string {
  if (w.id === "userQuota") return "套餐";
  if (w.id === "addOnQuota") return "加量包";
  if (w.id === "orgResourcePackage") return "组织";
  return w.name;
}

function validResetAt(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function earliestReset(tracks: QuotaRingTrack[]): number | null {
  const times = tracks
    .map((t) => t.resetsAt)
    .filter((v): v is number => v !== null);
  return times.length ? Math.min(...times) : null;
}

function buildTracks(
  windows: RawWindow[],
  colors: string[],
  labelOf: (w: RawWindow) => string,
  stale: boolean,
  maxRings: number,
): QuotaRingTrack[] {
  return windows.slice(0, maxRings).map((w, index) => ({
    id: w.id,
    label: labelOf(w),
    fullName: w.name,
    remaining: Math.max(0, Math.min(100, w.remaining)),
    color: colors[index % colors.length],
    resetsAt: validResetAt(w.resetsAt),
    stale,
  }));
}

export function buildQuotaRingCards(
  status: QuotaStatus | undefined,
  now: number,
): QuotaRingCard[] {
  if (!status) return [];
  const cards: QuotaRingCard[] = [];

  for (const provider of status.enabled) {
    const latest = status.latest.find((item) => item.provider === provider);
    const previous = status.previousReadings[provider];
    const reading = latest?.reading ?? previous?.reading;
    const at = latest?.reading ? latest.at : previous?.at;
    if (!reading) continue;

    const valid: RawWindow[] = reading.windows.filter(
      (w) => Number.isFinite(w.remaining) && w.remaining >= 0 && w.remaining <= 100,
    );
    if (!valid.length) continue;

    const stale =
      !latest?.reading ||
      !!latest?.error ||
      at == null ||
      !Number.isFinite(at) ||
      at > now ||
      now - at > 600_000;
    const accountName = reading.accountName || "已连接";

    if (provider === "antigravity") {
      const claude = valid
        .filter((w) => /claude/i.test(`${w.id} ${w.name}`))
        .sort((a, b) => durationRank(a) - durationRank(b));
      const main = valid
        .filter((w) => !/claude/i.test(`${w.id} ${w.name}`))
        .sort((a, b) => durationRank(a) - durationRank(b));

      if (main.length) {
        const rings = buildTracks(
          main,
          ANTIGRAVITY_COLORS,
          (w) => shortenCadenceLabel(w, /^(Gemini(\s+Models)?|Antigravity)\s*·\s*/i),
          stale,
          2,
        );
        cards.push({
          key: "antigravity",
          provider,
          brand: "antigravity",
          title: "Antigravity",
          accountName,
          stale,
          rings,
          resetsAt: earliestReset(rings),
        });
      }

      if (claude.length) {
        const rings = buildTracks(
          claude,
          CLAUDE_COLORS,
          (w) => shortenCadenceLabel(w, /^Claude\s*·\s*/i),
          stale,
          2,
        );
        cards.push({
          key: "antigravity:claude",
          provider,
          brand: "antigravity-claude",
          title: "Claude",
          subtitle: "Antigravity",
          accountName,
          stale,
          rings,
          resetsAt: earliestReset(rings),
        });
      }
      continue;
    }

    if (provider === "codex") {
      const sorted = [...valid].sort((a, b) => durationRank(a) - durationRank(b));
      const rings = buildTracks(
        sorted,
        CODEX_COLORS,
        (w) => shortenCadenceLabel(w, /^Codex\s*·\s*/i),
        stale,
        3,
      );
      cards.push({
        key: "codex",
        provider,
        brand: "codex",
        title: "ChatGPT",
        accountName,
        stale,
        rings,
        resetsAt: earliestReset(rings),
      });
      continue;
    }

    if (provider === "cursor") {
      const sorted = [...valid].sort((a, b) => cursorTrackRank(a) - cursorTrackRank(b));
      const rings = buildTracks(sorted, CURSOR_COLORS, cursorTrackLabel, stale, 3);
      cards.push({
        key: "cursor",
        provider,
        brand: "cursor",
        title: "Cursor",
        accountName,
        stale,
        rings,
        resetsAt: earliestReset(rings),
      });
      continue;
    }

    if (provider === "opencode-go") {
      const sorted = [...valid].sort((a, b) => durationRank(a) - durationRank(b));
      const rings = buildTracks(
        sorted,
        OPENCODE_COLORS,
        (w) => shortenCadenceLabel(w),
        stale,
        3,
      );
      cards.push({
        key: "opencode-go",
        provider,
        brand: "opencode-go",
        title: "OpenCode Go",
        accountName,
        stale,
        rings,
        resetsAt: earliestReset(rings),
      });
      continue;
    }

    if (provider === "qoder") {
      const sorted = [...valid].sort((a, b) => qoderTrackRank(a) - qoderTrackRank(b));
      const rings = buildTracks(sorted, QODER_COLORS, qoderTrackLabel, stale, 3);
      cards.push({
        key: "qoder",
        provider,
        brand: "qoder",
        title: "Qoder",
        accountName,
        stale,
        rings,
        resetsAt: earliestReset(rings),
      });
      continue;
    }

    const rings = buildTracks(
      valid,
      CURSOR_COLORS,
      (w) => shortenCadenceLabel(w),
      stale,
      3,
    );
    cards.push({
      key: provider,
      provider,
      brand: "generic",
      title: provider,
      accountName,
      stale,
      rings,
      resetsAt: earliestReset(rings),
    });
  }

  return cards;
}

export function providerRingCard(
  status: QuotaStatus | undefined,
  provider: string,
  now: number,
): QuotaRingCard | null {
  const cards = buildQuotaRingCards(status, now);
  return cards.find((c) => c.provider === provider) ?? null;
}

export function summaryRingCard(
  status: QuotaStatus | undefined,
  now: number,
): QuotaRingCard | null {
  const cards = buildQuotaRingCards(status, now);
  if (!cards.length) return null;
  const live = cards.filter((c) => !c.stale);
  const pool = live.length ? live : cards;
  return (
    [...pool].sort((a, b) => {
      const minA = Math.min(...a.rings.map((r) => r.remaining));
      const minB = Math.min(...b.rings.map((r) => r.remaining));
      return minA - minB;
    })[0] ?? null
  );
}

export function shortResetDuration(
  resetsAt: number | null,
  stale: boolean,
  now: number,
): string {
  if (stale) return "";
  if (resetsAt === null || !Number.isFinite(resetsAt) || resetsAt <= 0) return "";
  const seconds = Math.ceil((resetsAt - now) / 1000);
  if (seconds <= 0) return "刷新中";
  if (seconds < 60) return "<1m";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMins = minutes % 60;
  if (hours < 24) return remMins ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `${days}d ${remHours}h` : `${days}d`;
}

export function compactResetLabel(
  resetsAt: number | null,
  stale: boolean,
  now: number,
): string {
  if (stale) return "上次读数";
  if (resetsAt === null || !Number.isFinite(resetsAt) || resetsAt <= 0) return "";
  const seconds = Math.ceil((resetsAt - now) / 1000);
  if (seconds <= 0) return "等待刷新";
  if (seconds < 60) return "不足 1 分重置";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟后重置`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `${days} 天${remHours ? ` ${remHours} 时` : ""}后重置`;
  }
  return `${hours} 小时${rem ? ` ${rem} 分` : ""}后重置`;
}

export function previewQuotaCards(now: number): QuotaRingCard[] {
  const m = 60_000;
  const h = 3_600_000;
  const d = 86_400_000;
  return [
    {
      key: "codex",
      provider: "codex",
      brand: "codex",
      title: "ChatGPT",
      accountName: "Plus · demo@tracel.app",
      stale: false,
      resetsAt: now + 4 * h + 27 * m,
      rings: [
        {
          id: "codex:300",
          label: "5小时",
          fullName: "Codex · 5 小时",
          remaining: 86,
          color: CODEX_COLORS[0],
          resetsAt: now + 4 * h + 27 * m,
          stale: false,
        },
        {
          id: "codex:10080",
          label: "每周",
          fullName: "Codex · 每周",
          remaining: 64,
          color: CODEX_COLORS[1],
          resetsAt: now + 3 * d + 5 * h,
          stale: false,
        },
      ],
    },
    {
      key: "cursor",
      provider: "cursor",
      brand: "cursor",
      title: "Cursor",
      accountName: "Pro · demo@tracel.app",
      stale: false,
      resetsAt: now + 12 * d + 4 * h,
      rings: [
        {
          id: "totalPercentUsed",
          label: "总额",
          fullName: "套餐总额度",
          remaining: 78,
          color: CURSOR_COLORS[0],
          resetsAt: now + 12 * d + 4 * h,
          stale: false,
        },
        {
          id: "autoPercentUsed",
          label: "Auto",
          fullName: "Auto",
          remaining: 92,
          color: CURSOR_COLORS[1],
          resetsAt: now + 12 * d + 4 * h,
          stale: false,
        },
        {
          id: "apiPercentUsed",
          label: "API",
          fullName: "API 模型",
          remaining: 54,
          color: CURSOR_COLORS[2],
          resetsAt: now + 12 * d + 4 * h,
          stale: false,
        },
      ],
    },
    {
      key: "antigravity",
      provider: "antigravity",
      brand: "antigravity",
      title: "Antigravity",
      accountName: "本机 CLI",
      stale: false,
      resetsAt: now + 3 * h + 45 * m,
      rings: [
        {
          id: "gemini-5h",
          label: "5小时",
          fullName: "Gemini · 5 小时",
          remaining: 90,
          color: ANTIGRAVITY_COLORS[0],
          resetsAt: now + 3 * h + 45 * m,
          stale: false,
        },
        {
          id: "gemini-weekly",
          label: "每周",
          fullName: "Gemini · 每周",
          remaining: 72,
          color: ANTIGRAVITY_COLORS[1],
          resetsAt: now + 5 * d + 2 * h,
          stale: false,
        },
      ],
    },
    {
      key: "antigravity:claude",
      provider: "antigravity",
      brand: "antigravity-claude",
      title: "Claude",
      subtitle: "Antigravity",
      accountName: "本机 CLI",
      stale: false,
      resetsAt: now + 1 * h + 18 * m,
      rings: [
        {
          id: "claude-5h",
          label: "5小时",
          fullName: "Claude · 5 小时",
          remaining: 42,
          color: CLAUDE_COLORS[0],
          resetsAt: now + 1 * h + 18 * m,
          stale: false,
        },
        {
          id: "claude-weekly",
          label: "每周",
          fullName: "Claude · 每周",
          remaining: 68,
          color: CLAUDE_COLORS[1],
          resetsAt: now + 4 * d + 9 * h,
          stale: false,
        },
      ],
    },
  ];
}

export const PREVIEW_QUOTA_CARDS: QuotaRingCard[] = previewQuotaCards(Date.now());
