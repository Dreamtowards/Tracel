import { useI18n } from "@tracel/timeline";
import { Button } from "@tracel/timeline/desktop/components/ui/Button";
import {
  AlignLeft,
  CircleCheckBig,
  Clock,
  ExternalLink,
  ListTodo,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { useCalendarPrivacy } from "./CalendarPrivacy";
import { EditorDatePicker, type EventAnchorRect } from "./EventFields";
import type { CalendarTaskOverlay } from "./model";

export function TaskQuickPopover({
  task,
  anchorRect,
  onToggleComplete,
  onSave,
  onDelete,
  onOpenTasks,
  onClose,
}: {
  task: CalendarTaskOverlay;
  anchorRect: EventAnchorRect;
  onToggleComplete?: (taskId: string, completed: boolean) => Promise<void>;
  onSave?: (
    taskId: string,
    patch: { title?: string; notes?: string | null; dueDate?: string | null; dueTime?: string | null },
  ) => Promise<void>;
  onDelete?: (taskId: string) => Promise<void>;
  onOpenTasks?: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { text } = useCalendarPrivacy();
  const popoverRef = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes ?? "");
  const [dueDate, setDueDate] = useState(task.dueDate);
  const [dueTime, setDueTime] = useState(task.dueTime ?? "");
  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: anchorRect.right + 10,
    top: anchorRect.top,
  });

  useEffect(() => {
    setTitle(task.title);
    setNotes(task.notes ?? "");
    setDueDate(task.dueDate);
    setDueTime(task.dueTime ?? "");
  }, [task.id, task.title, task.notes, task.dueDate, task.dueTime]);

  const updatePosition = () => {
    const el = popoverRef.current;
    const width = el?.offsetWidth || 310;
    const height = el?.offsetHeight || 240;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 12;

    let left = anchorRect.right + 10;
    if (left + width > vw - pad) {
      const leftAlt = anchorRect.left - width - 10;
      left = leftAlt >= pad ? leftAlt : Math.max(pad, Math.min(vw - width - pad, anchorRect.left));
    }
    const top = Math.max(pad, Math.min(vh - height - pad, anchorRect.top - 6));
    setPos({ left, top });
  };

  useLayoutEffect(() => {
    updatePosition();
  }, [anchorRect, title, notes, dueDate, dueTime]);

  useEffect(() => {
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [anchorRect]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (target.closest("[data-radix-popper-content-wrapper]")) return;
      if (target.closest(".cal-event, .cal-allday-bar")) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const completed = task.status === "completed";
  const isDirty =
    title.trim() !== task.title ||
    (notes.trim() || null) !== (task.notes ?? null) ||
    dueDate !== task.dueDate ||
    (dueTime || null) !== (task.dueTime ?? null);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!onSave) {
      onClose();
      return;
    }
    const trimmed = title.trim();
    if (!trimmed) return;
    await onSave(task.id, {
      title: trimmed,
      notes: notes.trim() || null,
      dueDate: dueDate || null,
      dueTime: dueTime || null,
    });
    onClose();
  };

  const node = (
    <div
      ref={popoverRef}
      className="desktop-overlay cal-quick-popover cal-task-popover"
      role="dialog"
      aria-label={text(task.title)}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
    >
      <form onSubmit={(e) => void handleSave(e)}>
        <div className="cal-quick-head">
          <span className="cal-task-popover-list">
            <ListTodo size={12} />
            <span>{text(task.listTitle)}</span>
          </span>
          <div className="cal-quick-head-actions">
            {onOpenTasks && (
              <Button
                variant="ghost"
                className="cal-icon-btn"
                title={t("Open in Tasks")}
                aria-label={t("Open in Tasks")}
                onClick={() => {
                  onClose();
                  onOpenTasks();
                }}
              >
                <ExternalLink size={13} />
              </Button>
            )}
            {onDelete && (
              <Button
                variant="ghost"
                className="cal-icon-btn cal-quick-delete"
                title={t("Delete")}
                aria-label={t("Delete")}
                onClick={() => {
                  void onDelete(task.id);
                  onClose();
                }}
              >
                <Trash2 size={13} />
              </Button>
            )}
            <Button
              variant="ghost"
              className="cal-icon-btn"
              title={t("Close")}
              aria-label={t("Close")}
              onClick={onClose}
            >
              <X size={13} />
            </Button>
          </div>
        </div>

        <div className="cal-quick-body">
          <div className="cal-quick-title-row">
            <button
              type="button"
              className={`cal-task-check-circle cal-task-check-lg${completed ? " is-checked" : ""}`}
              aria-label={completed ? t("Mark incomplete") : t("Mark completed")}
              onClick={() => {
                void onToggleComplete?.(task.id, !completed);
              }}
            >
              {completed && <CircleCheckBig size={15} strokeWidth={2.1} />}
            </button>
            <input
              type="text"
              className={`cal-quick-title-input${completed ? " is-completed" : ""}`}
              value={title}
              readOnly={!onSave}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="cal-quick-row">
            <Clock size={13} className="cal-quick-icon" />
            <div className="cal-quick-datetime-line">
              <EditorDatePicker
                className="cal-quick-picker"
                value={dueDate}
                ariaLabel={t("Date")}
                showWeekday={false}
                onChange={(next) => setDueDate(next)}
              />
              <input
                type="time"
                className="cal-task-time-input"
                aria-label={t("Time")}
                value={dueTime}
                readOnly={!onSave}
                onChange={(e) => setDueTime(e.target.value)}
              />
              {dueTime && onSave && (
                <button
                  type="button"
                  className="cal-task-time-clear"
                  aria-label={t("Clear")}
                  onClick={() => setDueTime("")}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          </div>

          <div className="cal-quick-row cal-quick-row-top">
            <AlignLeft size={13} className="cal-quick-icon" />
            <textarea
              rows={2}
              className="cal-quick-inline-textarea"
              placeholder={t("Add notes")}
              value={notes}
              readOnly={!onSave}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        <div className="cal-quick-footer">
          {onToggleComplete && (
            <Button
              variant="ghost"
              className="cal-mini-btn"
              onClick={() => {
                void onToggleComplete(task.id, !completed);
                onClose();
              }}
            >
              {completed ? t("Mark incomplete") : t("Mark completed")}
            </Button>
          )}
          <div className="cal-footer-spacer" />
          {onSave && isDirty && (
            <>
              <Button variant="ghost" className="cal-mini-btn" onClick={onClose}>
                {t("Cancel")}
              </Button>
              <Button type="submit" variant="secondary" className="cal-mini-btn cal-primary-btn">
                {t("Save")}
              </Button>
            </>
          )}
        </div>
      </form>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(node, document.body) : node;
}
