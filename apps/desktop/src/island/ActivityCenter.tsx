import { useEffect, useRef, useState } from "react";
import {
  BellOff,
  ChevronLeft,
  ChevronRight,
  List,
  X,
  ArrowUpRight,
} from "lucide-react";
import {
  emptyQueue,
  reconcileQueue,
  suppressActivity,
  type ActivityCandidate,
} from "./activityQueue";
import type { IslandPage } from "./model";
export function useActivityQueue(candidates: ActivityCandidate[]) {
  const latest = useRef(candidates);
  latest.current = candidates;
  const [state, setState] = useState(emptyQueue);
  const signature = JSON.stringify(candidates);
  useEffect(
    () => setState((old) => reconcileQueue(old, latest.current, Date.now())),
    [signature],
  );
  useEffect(() => {
    const timer = setInterval(
      () => setState((old) => reconcileQueue(old, latest.current, Date.now())),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  return {
    entries: state.entries,
    suppress: (id: string, mode: "dismiss" | "snooze") =>
      setState((old) => suppressActivity(old, id, mode, Date.now())),
  };
}
export default function ActivityCenter({
  queue,
  expanded,
  onToggle,
  onView,
}: {
  queue: ReturnType<typeof useActivityQueue>;
  expanded: boolean;
  onToggle: () => void;
  onView: (page: IslandPage) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const topId = queue.entries[0]?.id;
  useEffect(() => {
    if (topId) setSelected(topId);
  }, [topId]);
  if (!queue.entries.length) return null;
  const requested = queue.entries.find((item) => item.id === selected);
  const current = requested ?? queue.entries[0];
  const index = queue.entries.indexOf(current);
  const cards = expanded ? queue.entries : [current];
  return (
    <section className="island-activity-center" aria-label="活动与提示">
      <div className="island-activity-heading">
        <span>
          活动与提示 <b>{queue.entries.length}</b>
        </span>
        <div>
          {!expanded && queue.entries.length > 1 && (
            <>
              <button
                aria-label="上一条活动"
                onClick={() =>
                  setSelected(
                    queue.entries[
                      (index + queue.entries.length - 1) % queue.entries.length
                    ].id,
                  )
                }
              >
                <ChevronLeft size={12} />
              </button>
              <small>
                {index + 1}/{queue.entries.length}
              </small>
              <button
                aria-label="下一条活动"
                onClick={() =>
                  setSelected(
                    queue.entries[(index + 1) % queue.entries.length].id,
                  )
                }
              >
                <ChevronRight size={12} />
              </button>
            </>
          )}
          <button
            aria-label={expanded ? "收起活动队列" : "展开活动队列"}
            aria-expanded={expanded}
            onClick={onToggle}
          >
            <List size={13} />
          </button>
        </div>
      </div>
      <div className={`island-activity-cards${expanded ? " all" : ""}`}>
        {cards.map((card) => (
          <article
            key={card.id}
            data-critical={card.priority >= 85 || undefined}
          >
            <button
              className="island-activity-content"
              onClick={() => onView(card.page)}
              title="查看详情"
            >
              <strong>
                {card.title}
                {card.ongoing && <small>进行中</small>}
              </strong>
              <span>{card.detail}</span>
            </button>
            <div className="island-activity-actions">
              <button
                aria-label={`查看${card.title}`}
                title={`${card.title} · ${card.detail}`}
                onClick={() => onView(card.page)}
              >
                <ArrowUpRight size={13} />
              </button>
              <button
                aria-label={`稍后提醒${card.title}`}
                title="10 分钟后再提醒"
                onClick={() => queue.suppress(card.id, "snooze")}
              >
                <BellOff size={13} />
              </button>
              <button
                aria-label={`关闭${card.title}`}
                title="关闭本次提示，恢复后再次发生时会提醒"
                onClick={() => queue.suppress(card.id, "dismiss")}
              >
                <X size={13} />
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
