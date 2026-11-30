import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronRight,
  CirclePause,
  Cpu,
  Gauge,
  Music2,
  RotateCcw,
  Timer,
} from "lucide-react";
import {
  byteRate,
  currentSample,
  focusRemaining,
  percent,
  quotaCards,
  timerLabel,
  type IslandPreferences,
  type IslandSnapshot,
} from "./model";

type Tab = "overview" | "quota" | "focus";
type Props = {
  preferences: IslandPreferences;
  snapshot: IslandSnapshot | null;
  error?: string;
  preview?: boolean;
  frameRef?: RefObject<HTMLElement | null>;
  onOpenMain: (page: "timeline" | "quota" | "metrics" | "island") => void;
  onClose?: () => void;
};

function useFocus(preview: boolean) {
  const key = `tracel.island.focus.${preview ? "preview" : "desktop"}.v1`;
  const [deadline, setDeadline] = useState<number | null>(() => {
    try {
      const value = Number(localStorage.getItem(key));
      return Number.isFinite(value) &&
        value > Date.now() &&
        value <= Date.now() + 25 * 60_000
        ? value
        : null;
    } catch {
      return null;
    }
  });
  const [paused, setPaused] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, deadline ? 1000 : 15_000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [deadline]);
  useEffect(() => {
    try {
      deadline
        ? localStorage.setItem(key, String(deadline))
        : localStorage.removeItem(key);
    } catch {
      /* Timer still works for this session. */
    }
  }, [deadline, key]);
  useEffect(() => {
    if (deadline !== null && now >= deadline) {
      setDeadline(null);
      setFinished(true);
    }
  }, [deadline, now]);
  const remaining =
    deadline !== null
      ? focusRemaining(deadline, now)
      : (paused ?? (finished ? 0 : 25 * 60));
  return {
    now,
    remaining,
    running: deadline !== null,
    finished,
    start: () => {
      setFinished(false);
      setDeadline(Date.now() + (paused ?? 25 * 60) * 1000);
      setPaused(null);
      setNow(Date.now());
    },
    pause: () => {
      setPaused(focusRemaining(deadline, Date.now()));
      setDeadline(null);
    },
    reset: () => {
      setDeadline(null);
      setPaused(null);
      setFinished(false);
    },
  };
}

export default function Island({
  preferences,
  snapshot,
  error,
  preview = false,
  frameRef,
  onOpenMain,
  onClose,
}: Props) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const expanded = hover || pinned || keyboard || menuOpen;
  const focus = useFocus(preview);
  const sample = currentSample(snapshot, Date.now());
  const enabled = !!snapshot?.collection.settings.enabled;
  const memory =
    sample?.memoryUsedBytes != null &&
    sample.memoryTotalBytes != null &&
    sample.memoryTotalBytes > 0
      ? (sample.memoryUsedBytes / sample.memoryTotalBytes) * 100
      : null;
  const cards = quotaCards(snapshot?.quota, Date.now());
  const time = new Date(focus.now);
  const clock = time.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const date = time.toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
  });
  const weekday = time.toLocaleDateString("zh-CN", { weekday: "short" });
  const status =
    error ||
    (!preview && (!enabled ? "未开启采集" : !sample ? "等待采样" : ""));
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  useEffect(() => {
    const dismiss = () => {
      setMenuOpen(false);
      setKeyboard(false);
      setHover(false);
    };
    window.addEventListener("blur", dismiss);
    return () => window.removeEventListener("blur", dismiss);
  }, []);

  const content =
    tab === "overview" ? (
      <div className="island-overview" key="overview">
        <div className="island-metrics">
          <div>
            <span>
              <Cpu size={13} />
              CPU
            </span>
            <strong>{percent(sample?.cpuPercent)}</strong>
            <i>
              <b
                style={{
                  width:
                    percent(sample?.cpuPercent) === "—"
                      ? "0%"
                      : percent(sample?.cpuPercent),
                }}
              />
            </i>
          </div>
          <div>
            <span>
              <Gauge size={13} />
              内存
            </span>
            <strong>{percent(memory)}</strong>
            <i>
              <b
                style={{
                  width: percent(memory) === "—" ? "0%" : percent(memory),
                }}
              />
            </i>
          </div>
          <div className="island-network">
            <span>网络</span>
            <strong>
              <ArrowDown size={12} />
              {byteRate(sample?.networkReceiveBytesPerSecond)}
            </strong>
            <small>
              <ArrowUp size={12} />
              {byteRate(sample?.networkSendBytesPerSecond)}
            </small>
          </div>
        </div>
        <button className="island-media" onClick={() => onOpenMain("metrics")}>
          <span className="island-album">
            <Music2 size={20} />
          </span>
          <span>
            <strong>{sample?.media?.title || "未在播放"}</strong>
            {sample?.media && (
              <small>
                {sample.media.artist || sample.media.application}
                {sample.media.playbackStatus === "playing" ? "" : " · 已暂停"}
              </small>
            )}
          </span>
          <ChevronRight size={15} />
        </button>
        {status && (
          <p className="island-status" role="status">
            {status}
          </p>
        )}
      </div>
    ) : tab === "quota" ? (
      <div className="island-quota" key="quota">
        {cards.length ? (
          <div className="island-quota-grid">
            {cards.map((card) => (
              <div key={card.key}>
                <span>
                  {card.provider}
                  <small>
                    {card.name}
                    {card.stale ? " · 上次读数" : ""}
                  </small>
                </span>
                <strong>{percent(card.remaining)}</strong>
                <i>
                  <b
                    style={{
                      width:
                        percent(card.remaining) === "—"
                          ? "0%"
                          : percent(card.remaining),
                    }}
                  />
                </i>
              </div>
            ))}
          </div>
        ) : (
          <div className="island-empty">
            <span>暂无额度数据</span>
            <button onClick={() => onOpenMain("metrics")}>
              设置 <ArrowUpRight size={13} />
            </button>
          </div>
        )}
      </div>
    ) : (
      <div className="island-focus" key="focus">
        <strong className="island-countdown">
          {timerLabel(focus.remaining)}
        </strong>
        {focus.finished && (
          <span className="island-focus-caption" role="status">
            已完成
          </span>
        )}
        <div className="island-focus-actions">
          <button
            className="island-primary"
            onClick={focus.running ? focus.pause : focus.start}
          >
            {focus.running ? (
              <CirclePause size={15} />
            ) : focus.finished ? (
              <Check size={15} />
            ) : (
              <Timer size={15} />
            )}
            {focus.running ? "暂停" : focus.finished ? "重新开始" : "开始"}
          </button>
          <button
            className="island-icon"
            title="重置"
            aria-label="重置计时"
            onClick={focus.reset}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </div>
    );

  return (
    <section
      ref={frameRef}
      className={`tracel-island ${preferences.theme}${expanded ? " is-expanded" : ""}`}
      aria-label="Tracel 灵动岛"
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest(".island-context-menu"))
          setMenuOpen(false);
      }}
      onPointerEnter={() => {
        clearTimeout(closeTimer.current);
        setHover(true);
      }}
      onPointerLeave={() => {
        closeTimer.current = setTimeout(() => setHover(false), 280);
      }}
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) setKeyboard(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setKeyboard(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setMenuOpen(false);
          setPinned(false);
          setHover(false);
          setKeyboard(false);
          (document.activeElement as HTMLElement)?.blur();
        }
      }}
    >
      <header className="island-header">
        <button
          className="island-clockline"
          aria-label="固定或收起灵动岛"
          aria-expanded={expanded}
          onClick={() => setPinned((value) => !value)}
          onDoubleClick={() => onOpenMain("timeline")}
        >
          <time dateTime={time.toISOString()}>{clock}</time>
          <span className="island-date">{date}</span>
          <span className="island-weekday">{weekday}</span>
        </button>
      </header>
      <div
        className="island-expanded-content"
        inert={!expanded}
        aria-hidden={!expanded}
      >
        <div
          role="tabpanel"
          id="island-tabpanel"
          aria-labelledby={`island-tab-${tab}`}
          className="island-tabpanel"
        >
          {content}
        </div>
        <nav
          role="tablist"
          aria-label="灵动岛页面"
          className="island-pagination"
        >
          {(
            [
              ["overview", "状态"],
              ["quota", "额度"],
              ["focus", "专注"],
            ] as const
          ).map(([id, label], index, pages) => (
            <button
              key={id}
              role="tab"
              id={`island-tab-${id}`}
              aria-label={label}
              aria-controls="island-tabpanel"
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={(event) => {
                const next =
                  event.key === "ArrowRight"
                    ? (index + 1) % pages.length
                    : event.key === "ArrowLeft"
                      ? (index + pages.length - 1) % pages.length
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? pages.length - 1
                          : null;
                if (next !== null) {
                  event.preventDefault();
                  setTab(pages[next][0]);
                  document
                    .getElementById(`island-tab-${pages[next][0]}`)
                    ?.focus();
                }
              }}
            >
              <span className="island-page-dot" aria-hidden="true" />
              <span className="island-dot-label" aria-hidden="true">
                {label}
              </span>
            </button>
          ))}
        </nav>
      </div>
      {menuOpen && (
        <div
          className="island-context-menu"
          role="menu"
          aria-label="灵动岛操作"
        >
          <button
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onOpenMain("timeline");
            }}
          >
            打开 Tracel
          </button>
          <button
            role="menuitemcheckbox"
            aria-checked={pinned}
            onClick={() => {
              setPinned((value) => !value);
              setMenuOpen(false);
            }}
          >
            {pinned ? "取消固定" : "固定展开"}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onOpenMain("island");
            }}
          >
            设置
          </button>
          {onClose && (
            <button role="menuitem" onClick={onClose}>
              关闭灵动岛
            </button>
          )}
        </div>
      )}
      {focus.running && (
        <div
          className="island-focus-progress"
          style={
            {
              "--focus-progress": `${100 * (1 - focus.remaining / 1500)}%`,
            } as CSSProperties
          }
        />
      )}
    </section>
  );
}
