import { useId } from "react";
import type { QuotaStatus } from "@tracel/quota/local";
import {
  buildQuotaRingCards,
  compactResetLabel,
  previewQuotaCards,
  ringToneColor,
  shortResetDuration,
  type QuotaRingBrand,
  type QuotaRingCard,
  type QuotaRingTrack,
} from "./quotaRingModel";

const ANTIGRAVITY_PATH =
  "M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z";

const CLAUDE_PATH =
  "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z";

const OPENAI_PATH =
  "M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z";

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
        <path fillRule="evenodd" clipRule="evenodd" d={OPENAI_PATH} />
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

function quotaArcPath(cx: number, cy: number, r: number, fraction: number) {
  const clamped = Math.max(0.004, Math.min(0.999, fraction));
  const angle = clamped * 2 * Math.PI - Math.PI / 2;
  const startX = cx;
  const startY = cy - r;
  const endX = cx + r * Math.cos(angle);
  const endY = cy + r * Math.sin(angle);
  const largeArc = clamped > 0.5 ? 1 : 0;
  return `M ${startX.toFixed(3)} ${startY.toFixed(3)} A ${r} ${r} 0 ${largeArc} 1 ${endX.toFixed(3)} ${endY.toFixed(3)}`;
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
      ? 6.0
      : count === 2
        ? 4.9
        : 3.9
    : count === 1
      ? 5.6
      : count === 2
        ? 4.9
        : 3.9;
  const gap = compact ? (count === 3 ? 1.8 : 2.3) : count === 3 ? 2.0 : 2.4;
  const outerRadius = 26.2;
  const logoSize = compact
    ? Math.max(
        8,
        Math.round(size * (count === 3 ? 0.31 : count === 2 ? 0.35 : 0.4)),
      )
    : count === 3
      ? Math.round(size * 0.23)
      : count === 2
        ? Math.round(size * 0.28)
        : Math.round(size * 0.34);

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
        shapeRendering="geometricPrecision"
        aria-hidden="true"
      >
        <g>
          {rings.slice(0, 3).map((ring, index) => {
            const radius = outerRadius - index * (stroke + gap);
            const fraction = Math.max(0, Math.min(100, ring.remaining)) / 100;
            const tone = ringToneColor(ring.remaining, ring.color);
            const glowStyle = compact
              ? undefined
              : { filter: `drop-shadow(0 0 2.5px ${tone}44)` };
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
                {fraction >= 0.996 && (
                  <circle
                    cx="32"
                    cy="32"
                    r={radius}
                    fill="none"
                    stroke={tone}
                    strokeWidth={stroke}
                    style={glowStyle}
                  />
                )}
                {fraction > 0.004 && fraction < 0.996 && (
                  <path
                    d={quotaArcPath(32, 32, radius, fraction)}
                    fill="none"
                    stroke={tone}
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    style={glowStyle}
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
            const resetShort = shortResetDuration(
              ring.resetsAt,
              ring.stale || card.stale,
              now,
            );
            return (
              <div key={ring.id} className="island-ring-track-row">
                <i style={{ background: tone }} aria-hidden="true" />
                <span className="island-ring-track-label">{ring.label}</span>
                {resetShort && (
                  <em className="island-ring-track-reset">{resetShort}</em>
                )}
                <b>{Math.round(ring.remaining)}%</b>
              </div>
            );
          })}
        </div>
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
  const cards = liveCards.length
    ? liveCards
    : preview
      ? previewQuotaCards(now)
      : [];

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
