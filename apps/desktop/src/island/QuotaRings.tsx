import { useId } from "react";
import type { QuotaStatus } from "@tracel/quota/local";
import {
  buildQuotaRingCards,
  compactResetLabel,
  PREVIEW_QUOTA_CARDS,
  ringToneColor,
  type QuotaRingBrand,
  type QuotaRingCard,
  type QuotaRingTrack,
} from "./quotaRingModel";

const ANTIGRAVITY_PATH =
  "M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z";

const CLAUDE_PATH =
  "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z";

const CODEX_PATH =
  "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z";

const CURSOR_PATH =
  "M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z";

export function ProviderBrandLogo({
  brand,
  size = 18,
}: {
  brand: QuotaRingBrand;
  size?: number;
}) {
  const gradId = useId();
  if (brand === "codex") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" clipRule="evenodd" d={CODEX_PATH} />
      </svg>
    );
  }
  if (brand === "cursor") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={CURSOR_PATH} />
      </svg>
    );
  }
  if (brand === "antigravity") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="22" x2="24" y2="2" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#3186ff" />
            <stop offset="35%" stopColor="#00b95c" />
            <stop offset="68%" stopColor="#fbbc04" />
            <stop offset="100%" stopColor="#fc413d" />
          </linearGradient>
        </defs>
        <path d={ANTIGRAVITY_PATH} fill={`url(#${gradId})`} />
      </svg>
    );
  }
  if (brand === "antigravity-claude") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="13" y1="24" x2="24" y2="13" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#3186ff" />
            <stop offset="40%" stopColor="#00b95c" />
            <stop offset="72%" stopColor="#fbbc04" />
            <stop offset="100%" stopColor="#fc413d" />
          </linearGradient>
        </defs>
        <g transform="translate(0 0) scale(0.86)">
          <path d={CLAUDE_PATH} fill="#d97757" />
        </g>
        <circle cx="18.2" cy="18.2" r="5.3" className="island-brand-badge-bg" />
        <g transform="translate(14.5 14.5) scale(0.31)">
          <path d={ANTIGRAVITY_PATH} fill={`url(#${gradId})`} />
        </g>
      </svg>
    );
  }
  if (brand === "qoder") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2.4 20.5 7v10L12 21.6 3.5 17V7L12 2.4Zm0 3.2L6.4 8.6v6.8L12 18.4l2.7-1.45-2.15-1.55a.9.9 0 1 1 1.05-1.46l2.65 1.9 1.35-.73V8.6L12 5.6Z" />
      </svg>
    );
  }
  if (brand === "opencode-go") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M4 2h16v20H4V2Zm4 4v12h8V6H8Z" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 8v4l2.8 1.8" strokeLinecap="round" />
    </svg>
  );
}

export function ActivityRing({
  rings,
  brand,
  size = 58,
  compact = false,
}: {
  rings: QuotaRingTrack[];
  brand: QuotaRingBrand;
  size?: number;
  compact?: boolean;
}) {
  const count = Math.max(1, Math.min(3, rings.length));
  const stroke = compact
    ? count === 1
      ? 6.6
      : count === 2
        ? 5.6
        : 4.5
    : count === 1
      ? 5.6
      : count === 2
        ? 4.9
        : 3.9;
  const gap = compact ? (count === 3 ? 2.1 : 2.6) : count === 3 ? 2.0 : 2.4;
  const outerRadius = compact ? 26.8 : 27.6;
  const logoSize = compact
    ? Math.round(size * (count === 3 ? 0.38 : 0.44))
    : count === 3
      ? 16
      : count === 2
        ? 21
        : 24;

  return (
    <div
      className={`island-ring-wrap${compact ? " is-compact" : ""}`}
      style={{ width: size, height: size }}
    >
      <svg
        className="island-ring-svg"
        width={size}
        height={size}
        viewBox="0 0 64 64"
        aria-hidden="true"
      >
        <g transform="rotate(-90 32 32)">
          {rings.slice(0, 3).map((ring, index) => {
            const radius = outerRadius - index * (stroke + gap);
            const circumference = 2 * Math.PI * radius;
            const fraction = Math.max(0, Math.min(100, ring.remaining)) / 100;
            const offset = circumference * (1 - fraction);
            const tone = ringToneColor(ring.remaining, ring.color);
            return (
              <g key={ring.id}>
                <circle
                  cx="32"
                  cy="32"
                  r={radius}
                  fill="none"
                  stroke={tone}
                  strokeOpacity={compact ? 0.24 : 0.16}
                  strokeWidth={stroke}
                />
                {fraction > 0.004 && (
                  <circle
                    cx="32"
                    cy="32"
                    r={radius}
                    fill="none"
                    stroke={tone}
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={offset}
                    style={
                      compact
                        ? undefined
                        : { filter: `drop-shadow(0 0 2.5px ${tone}44)` }
                    }
                  />
                )}
              </g>
            );
          })}
        </g>
      </svg>
      <span className="island-ring-center" aria-hidden="true">
        <ProviderBrandLogo brand={brand} size={logoSize} />
      </span>
    </div>
  );
}

function QuotaRingCardView({
  card,
  now,
  onOpen,
}: {
  card: QuotaRingCard;
  now: number;
  onOpen: () => void;
}) {
  const reset = compactResetLabel(card.resetsAt, card.stale, now);
  const tooltip = [
    card.subtitle ? `${card.title} (${card.subtitle})` : card.title,
    card.accountName,
    ...card.rings.map((r) => `${r.fullName}: 剩余 ${Math.round(r.remaining)}%`),
    reset,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <button
      className={`island-quota-ring-card${card.stale ? " is-stale" : ""}`}
      title={tooltip}
      onClick={onOpen}
    >
      <ActivityRing rings={card.rings} brand={card.brand} size={58} />
      <div className="island-ring-meta">
        <div className="island-ring-head">
          <strong>{card.title}</strong>
          {card.subtitle && <em>{card.subtitle}</em>}
          {card.stale && (
            <span className="island-ring-stale" title="上次读数">
              上次
            </span>
          )}
        </div>
        <div className="island-ring-tracks">
          {card.rings.map((ring) => {
            const tone = ringToneColor(ring.remaining, ring.color);
            return (
              <div key={ring.id} className="island-ring-track-row">
                <i style={{ background: tone }} aria-hidden="true" />
                <span>{ring.label}</span>
                <b>{Math.round(ring.remaining)}%</b>
              </div>
            );
          })}
        </div>
        {reset && <small className="island-ring-reset">{reset}</small>}
      </div>
    </button>
  );
}

export default function QuotaRingPage({
  status,
  now,
  preview = false,
  onOpenMain,
}: {
  status: QuotaStatus | undefined;
  now: number;
  preview?: boolean;
  onOpenMain: (page: "timeline" | "quota" | "metrics" | "island") => void;
}) {
  const liveCards = buildQuotaRingCards(status, now);
  const cards = liveCards.length ? liveCards : preview ? PREVIEW_QUOTA_CARDS : [];

  return (
    <div className="island-quota" key="quota">
      {cards.length ? (
        <div
          className={`island-quota-rings-grid${cards.length === 1 ? " single" : ""}`}
        >
          {cards.map((card) => (
            <QuotaRingCardView
              key={card.key}
              card={card}
              now={now}
              onOpen={() => onOpenMain("quota")}
            />
          ))}
        </div>
      ) : (
        <div className="island-ring-empty">
          <ActivityRing
            rings={[
              {
                id: "empty-1",
                label: "",
                fullName: "",
                remaining: 0,
                color: "#8e8e93",
                resetsAt: null,
                stale: false,
              },
              {
                id: "empty-2",
                label: "",
                fullName: "",
                remaining: 0,
                color: "#8e8e93",
                resetsAt: null,
                stale: false,
              },
            ]}
            brand="generic"
            size={48}
          />
          <strong>暂无已启用的 AI 额度</strong>
          <span>开启数据源检测后，各平台用量圆环将集中显示在这里</span>
          <button
            className="island-shelf-enable"
            onClick={() => onOpenMain("metrics")}
          >
            配置数据源
          </button>
        </div>
      )}
    </div>
  );
}
