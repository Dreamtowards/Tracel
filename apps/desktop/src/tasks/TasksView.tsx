import { useI18n } from "@tracel/timeline";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  CornerDownRight,
  GripVertical,
  IndentDecrease,
  IndentIncrease,
  ListPlus,
  Loader2,
  MoreVertical,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "../components/ui/Button";
import { Calendar } from "../components/ui/Calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/Popover";
import {
  buildTaskTree,
  compareTasksOrder,
  formatDueBadge,
  isSameMovePosition,
  localTodayDateKey,
  PROVIDER_GOOGLE,
  resolveDropTarget,
  type FlatTaskRow,
  type TaskAccount,
  type TaskDropTarget,
  type TaskItem,
  type TaskList,
  type TaskMoveRequest,
  type TasksBackend,
  type TasksBootstrapPayload,
} from "./model";
import { TasksGoogleConnectDialog } from "./TasksGoogleConnectDialog";
import "./tasks.css";

const CHECKED_LISTS_PREF_KEY = "tracel.tasks.checkedListIds";
const SIDEBAR_OPEN_PREF_KEY = "tracel.tasks.sidebarOpen";

const EMPTY_BOOTSTRAP: TasksBootstrapPayload = {
  accounts: [],
  lists: [],
  tasks: [],
  sync: {
    pendingOutboxCount: 0,
    syncing: false,
    lastError: null,
    lastSyncedAtMs: null,
  },
  oauthConfigured: false,
  oauthClientIdHint: null,
  oauthSource: null,
  oauthHasCustomConfig: false,
};

interface ActivePointerDrag {
  taskId: string;
  sourceListId: string;
  title: string;
  hasChildren: boolean;
  childCount: number;
  accountId: string;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  active: boolean;
}

interface BoardDropState {
  targetListId: string;
  target: TaskDropTarget;
  lineTop: number;
}

function readJsonPref<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonPref(key: string, value: unknown) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // ignore
  }
}

function parseYmdToDate(ymd: string | null): Date | undefined {
  if (!ymd) return undefined;
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d);
}

function dateToYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function DueDateTimePicker({
  dueDate,
  dueTime,
  todayKey,
  onChange,
  triggerLabel,
  compact = false,
}: {
  dueDate: string | null;
  dueTime: string | null;
  todayKey: string;
  onChange: (nextDate: string | null, nextTime: string | null) => void;
  triggerLabel?: string;
  compact?: boolean;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const badge = formatDueBadge(dueDate, dueTime, todayKey, locale);
  const selectedDate = parseYmdToDate(dueDate);

  const tomorrowKey = useMemo(() => {
    const dt = new Date();
    dt.setDate(dt.getDate() + 1);
    return dateToYmd(dt);
  }, []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="gt-due-chip-wrap" data-no-drag="true">
        <PopoverTrigger asChild>
          <button
            type="button"
            className={`gt-due-chip${badge ? ` is-${badge.tone}` : " is-empty"}${compact ? " is-compact" : ""}`}
            onClick={(e) => e.stopPropagation()}
          >
            <Clock size={11} />
            <span>{badge ? badge.label : (triggerLabel ?? t("Date & time"))}</span>
          </button>
        </PopoverTrigger>
        {(dueDate || dueTime) && (
          <button
            type="button"
            className="gt-due-clear"
            aria-label={t("Clear date")}
            onClick={(e) => {
              e.stopPropagation();
              onChange(null, null);
            }}
          >
            <X size={11} />
          </button>
        )}
      </div>

      <PopoverContent
        className="gt-datetime-popover"
        align="start"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="gt-datetime-presets">
          <button
            type="button"
            className={`gt-preset-btn${dueDate === todayKey ? " is-active" : ""}`}
            onClick={() => onChange(todayKey, dueTime)}
          >
            {t("Today")}
          </button>
          <button
            type="button"
            className={`gt-preset-btn${dueDate === tomorrowKey ? " is-active" : ""}`}
            onClick={() => onChange(tomorrowKey, dueTime)}
          >
            {t("Tomorrow")}
          </button>
          {(dueDate || dueTime) && (
            <button
              type="button"
              className="gt-preset-btn is-muted"
              onClick={() => {
                onChange(null, null);
                setOpen(false);
              }}
            >
              {t("Clear date")}
            </button>
          )}
        </div>

        <Calendar
          mode="single"
          selected={selectedDate}
          onSelect={(day) => {
            if (!day) return;
            onChange(dateToYmd(day), dueTime);
          }}
        />

        <div className="gt-time-row">
          <label className="gt-time-label">
            <Clock size={12} />
            <span>{t("Time")}</span>
          </label>
          <input
            type="time"
            className="gt-time-input"
            value={dueTime ?? ""}
            onChange={(e) => {
              const val = e.target.value || null;
              onChange(dueDate ?? (val ? todayKey : null), val);
            }}
          />
          {dueTime && (
            <button
              type="button"
              className="gt-time-clear"
              onClick={() => onChange(dueDate, null)}
              aria-label={t("Clear")}
            >
              <X size={12} />
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SidebarListRow({
  list,
  checked,
  activeCount,
  dropHighlight,
  onToggle,
  onRename,
  onDelete,
  setItemRef,
}: {
  list: TaskList;
  checked: boolean;
  activeCount: number;
  dropHighlight: boolean;
  onToggle: () => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  setItemRef: (el: HTMLDivElement | null) => void;
}) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState(list.title);

  useEffect(() => {
    setDraftTitle(list.title);
  }, [list.title]);

  return (
    <div
      ref={setItemRef}
      className={`gt-sidebar-list-row${dropHighlight ? " is-drop-target" : ""}`}
    >
      <label className="gt-sidebar-check-label" title={list.title}>
        <input type="checkbox" checked={checked} onChange={onToggle} />
        <span className={`gt-sidebar-checkbox${checked ? " is-checked" : ""}`}>
          {checked && <Check size={10} strokeWidth={3} />}
        </span>
        <span className="gt-sidebar-list-name">{list.title}</span>
      </label>

      {dropHighlight ? (
        <span className="gt-list-drop-pill">{t("Move to list")}</span>
      ) : (
        activeCount > 0 && <span className="gt-sidebar-list-count">{activeCount}</span>
      )}

      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="gt-sidebar-list-more" aria-label={list.title}>
            <MoreVertical size={13} />
          </button>
        </PopoverTrigger>
        <PopoverContent className="gt-list-popover" align="start">
          <form
            className="gt-inline-rename"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = draftTitle.trim();
              if (trimmed && trimmed !== list.title) {
                void onRename(list.id, trimmed);
              }
              setMenuOpen(false);
            }}
          >
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              aria-label={t("List name")}
            />
            <Button type="submit" variant="secondary" className="gt-mini-btn">
              {t("Save")}
            </Button>
          </form>
          {!list.isDefault && (
            <button
              type="button"
              className="gt-popover-danger"
              onClick={() => {
                setMenuOpen(false);
                void onDelete(list.id);
              }}
            >
              <Trash2 size={13} />
              <span>{t("Delete list")}</span>
            </button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function InlineTaskRow({
  row,
  expanded,
  focusField,
  activeChildCount,
  isDraggingSelf,
  isDropParentTarget,
  canIndent,
  todayKey,
  sameAccountLists,
  addingSubtask,
  subtaskDraft,
  onSubtaskDraftChange,
  onCancelSubtask,
  onSubmitSubtask,
  onStartAddingSubtask,
  onExpand,
  onToggleCollapse,
  onToggleStatus,
  onUpdateTask,
  onIndent,
  onPromote,
  onMoveToList,
  onDelete,
  onStartDrag,
  setRowRef,
}: {
  row: FlatTaskRow;
  expanded: boolean;
  focusField: "title" | "notes" | null;
  activeChildCount: number;
  isDraggingSelf: boolean;
  isDropParentTarget: boolean;
  canIndent: boolean;
  todayKey: string;
  sameAccountLists: readonly TaskList[];
  addingSubtask: boolean;
  subtaskDraft: string;
  onSubtaskDraftChange: (v: string) => void;
  onCancelSubtask: () => void;
  onSubmitSubtask: () => void;
  onStartAddingSubtask: () => void;
  onExpand: (field: "title" | "notes") => void;
  onToggleCollapse: () => void;
  onToggleStatus: () => void;
  onUpdateTask: (patch: {
    title?: string;
    notes?: string | null;
    dueDate?: string | null;
    dueTime?: string | null;
  }) => Promise<void>;
  onIndent: () => void;
  onPromote: () => void;
  onMoveToList: (listId: string) => void;
  onDelete: () => void;
  onStartDrag: (e: React.PointerEvent<HTMLElement>, force: boolean) => void;
  setRowRef: (el: HTMLDivElement | null) => void;
}) {
  const { t, locale } = useI18n();
  const { task, depth } = row;
  const [titleDraft, setTitleDraft] = useState(task.title);
  const [notesDraft, setNotesDraft] = useState(task.notes ?? "");
  const [menuOpen, setMenuOpen] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const notesInputRef = useRef<HTMLTextAreaElement>(null);
  const dueBadge = formatDueBadge(task.dueDate, task.dueTime, todayKey, locale);

  useEffect(() => {
    setTitleDraft(task.title);
  }, [task.id, task.title]);

  useEffect(() => {
    setNotesDraft(task.notes ?? "");
  }, [task.id, task.notes]);

  useLayoutEffect(() => {
    if (!expanded || !focusField) return;
    if (focusField === "notes") {
      const el = notesInputRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
      return;
    }
    const el = titleInputRef.current;
    if (el) {
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
  }, [expanded, focusField]);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(task.title);
      return;
    }
    if (trimmed !== task.title) {
      void onUpdateTask({ title: trimmed });
    }
  };

  const commitNotes = () => {
    const trimmed = notesDraft.trim();
    const next = trimmed || null;
    if (next !== (task.notes ?? null)) {
      void onUpdateTask({ notes: next });
    }
  };

  return (
    <div className="gt-row-wrapper">
      <div
        ref={setRowRef}
        className={`gt-task-row${depth === 1 ? " is-subtask" : ""}${row.isLastChild ? " is-last-subtask" : ""}${expanded ? " is-expanded" : ""}${isDraggingSelf ? " is-dragging" : ""}${isDropParentTarget ? " is-nest-target" : ""}`}
        onPointerDown={(e) => onStartDrag(e, false)}
        onClick={(e) => {
          const targetEl = e.target as HTMLElement;
          if (targetEl.closest("button, [data-no-expand='true']")) return;
          if (!expanded) {
            const field = targetEl.closest(".gt-task-notes-preview") ? "notes" : "title";
            onExpand(field);
          }
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Tab" && !e.shiftKey && canIndent) {
            e.preventDefault();
            onIndent();
          } else if (e.key === "Tab" && e.shiftKey && depth === 1) {
            e.preventDefault();
            onPromote();
          }
        }}
        tabIndex={0}
      >
        <button
          type="button"
          className="gt-drag-grip"
          aria-label={t("Drag to reorder or drag right to make subtask")}
          onPointerDown={(e) => onStartDrag(e, true)}
        >
          <GripVertical size={13} />
        </button>

        {depth === 0 ? (
          activeChildCount > 0 ? (
            <button
              type="button"
              className="gt-collapse-btn"
              data-no-drag="true"
              aria-label={row.isCollapsed ? t("Expand subtasks") : t("Collapse subtasks")}
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse();
              }}
            >
              {row.isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </button>
          ) : null
        ) : (
          <span className="gt-subtask-connector" aria-hidden="true">
            <CornerDownRight size={11} />
          </span>
        )}

        <button
          type="button"
          className="gt-check-circle"
          data-no-drag="true"
          aria-label={t("Mark completed")}
          onClick={(e) => {
            e.stopPropagation();
            onToggleStatus();
          }}
        >
          <Check size={10} strokeWidth={2.6} className="gt-check-preview" />
        </button>

        <div className="gt-task-body">
          {expanded ? (
            <>
              <div className="gt-task-head-line">
                <input
                  ref={titleInputRef}
                  type="text"
                  className="gt-inline-title-edit"
                  data-no-drag="true"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitle}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                      setTitleDraft(task.title);
                      e.currentTarget.blur();
                    }
                  }}
                />
                {row.totalChildCount > 0 && (
                  <span className="gt-subtask-badge" title={t("Subtask")}>
                    {row.completedChildCount}/{row.totalChildCount}
                  </span>
                )}
              </div>

              <textarea
                ref={notesInputRef}
                className="gt-inline-notes-edit"
                data-no-drag="true"
                rows={notesDraft.includes("\n") ? Math.min(4, notesDraft.split("\n").length) : 1}
                placeholder={t("Details")}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                onBlur={commitNotes}
              />

              <div className="gt-inline-footer-row" data-no-drag="true">
                <DueDateTimePicker
                  dueDate={task.dueDate}
                  dueTime={task.dueTime}
                  todayKey={todayKey}
                  onChange={(nextDate, nextTime) => {
                    void onUpdateTask({ dueDate: nextDate, dueTime: nextTime });
                  }}
                />

                <div className="gt-expanded-tools">
                  {depth === 0 && (
                    <button
                      type="button"
                      className="gt-tool-btn"
                      title={t("Add subtask")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartAddingSubtask();
                      }}
                    >
                      <Plus size={13} />
                    </button>
                  )}
                  {canIndent && (
                    <button
                      type="button"
                      className="gt-tool-btn"
                      title={t("Indent as subtask")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onIndent();
                      }}
                    >
                      <IndentIncrease size={13} />
                    </button>
                  )}
                  {depth === 1 && (
                    <button
                      type="button"
                      className="gt-tool-btn"
                      title={t("Promote to top level")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onPromote();
                      }}
                    >
                      <IndentDecrease size={13} />
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="gt-task-head-line">
                <span className="gt-task-title">{task.title}</span>
                {row.totalChildCount > 0 && (
                  <span className="gt-subtask-badge" title={t("Subtask")}>
                    {row.completedChildCount}/{row.totalChildCount}
                  </span>
                )}
              </div>
              {task.notes && <div className="gt-task-notes-preview">{task.notes}</div>}
              {dueBadge && (
                <div className="gt-task-due-line">
                  <DueDateTimePicker
                    dueDate={task.dueDate}
                    dueTime={task.dueTime}
                    todayKey={todayKey}
                    compact
                    onChange={(nextDate, nextTime) => {
                      void onUpdateTask({ dueDate: nextDate, dueTime: nextTime });
                    }}
                  />
                </div>
              )}
            </>
          )}
        </div>

        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="gt-row-menu-btn"
              data-no-drag="true"
              aria-label={task.title}
              onClick={(e) => e.stopPropagation()}
            >
              <MoreVertical size={13} />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="gt-task-menu-popover"
            align="end"
            onClick={(e) => e.stopPropagation()}
          >
            {depth === 0 && (
              <button
                type="button"
                className="gt-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onStartAddingSubtask();
                }}
              >
                <Plus size={13} />
                <span>{t("Add subtask")}</span>
              </button>
            )}
            {canIndent && (
              <button
                type="button"
                className="gt-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onIndent();
                }}
              >
                <IndentIncrease size={13} />
                <span>{t("Indent as subtask")}</span>
              </button>
            )}
            {depth === 1 && (
              <button
                type="button"
                className="gt-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onPromote();
                }}
              >
                <IndentDecrease size={13} />
                <span>{t("Promote to top level")}</span>
              </button>
            )}
            {sameAccountLists.length > 1 && (
              <div className="gt-menu-move-section">
                <span className="gt-menu-section-label">{t("Move to list")}</span>
                {sameAccountLists
                  .filter((l) => l.id !== task.listId)
                  .map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      className="gt-menu-item"
                      onClick={() => {
                        setMenuOpen(false);
                        onMoveToList(l.id);
                      }}
                    >
                      <span>{l.title}</span>
                    </button>
                  ))}
              </div>
            )}
            <button
              type="button"
              className="gt-menu-item is-danger"
              onClick={() => {
                setMenuOpen(false);
                onDelete();
              }}
            >
              <Trash2 size={13} />
              <span>{t("Delete task")}</span>
            </button>
          </PopoverContent>
        </Popover>
      </div>

      {addingSubtask && (
        <form
          className="gt-subtask-add-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmitSubtask();
          }}
        >
          <CornerDownRight size={11} className="gt-subtask-connector" />
          <input
            type="text"
            autoFocus
            placeholder={t("Add a subtask...")}
            value={subtaskDraft}
            onChange={(e) => onSubtaskDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onCancelSubtask();
            }}
          />
          <Button
            type="submit"
            variant="secondary"
            className="gt-mini-btn"
            disabled={!subtaskDraft.trim()}
          >
            {t("Save")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="gt-mini-btn"
            onClick={onCancelSubtask}
          >
            {t("Cancel")}
          </Button>
        </form>
      )}
    </div>
  );
}

export default function TasksView({ backend }: { backend: TasksBackend }) {
  const { t } = useI18n();
  const columnBodyRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const columnRefs = useRef<Map<string, HTMLElement>>(new Map());
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const sidebarListRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const [bootstrap, setBootstrap] = useState<TasksBootstrapPayload>(EMPTY_BOOTSTRAP);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(
    () => readJsonPref<boolean>(SIDEBAR_OPEN_PREF_KEY, true),
  );
  const [checkedListIds, setCheckedListIds] = useState<string[]>(() =>
    readJsonPref<string[]>(CHECKED_LISTS_PREF_KEY, []),
  );
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [expandedFocusField, setExpandedFocusField] = useState<"title" | "notes" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [completedOpenByList, setCompletedOpenByList] = useState<Record<string, boolean>>({});
  const [connectDialogOpen, setConnectDialogOpen] = useState(false);

  // Per-column inline composer state
  const [addingListId, setAddingListId] = useState<string | null>(null);
  const [composerTitle, setComposerTitle] = useState("");
  const [composerNotes, setComposerNotes] = useState("");
  const [composerDueDate, setComposerDueDate] = useState<string | null>(null);
  const [composerDueTime, setComposerDueTime] = useState<string | null>(null);

  // Column menu rename state
  const [renamingListId, setRenamingListId] = useState<string | null>(null);
  const [renamingListTitle, setRenamingListTitle] = useState("");
  const [openColumnMenuId, setOpenColumnMenuId] = useState<string | null>(null);

  // Inline subtask creation
  const [addingSubtaskFor, setAddingSubtaskFor] = useState<string | null>(null);
  const [subtaskTitle, setSubtaskTitle] = useState("");

  // Sidebar new list creation
  const [creatingListAccount, setCreatingListAccount] = useState<string | null>(null);
  const [newListTitle, setNewListTitle] = useState("");

  // Drag & drop state
  const pointerDragRef = useRef<ActivePointerDrag | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActivePointerDrag | null>(null);
  const [boardDrop, setBoardDrop] = useState<BoardDropState | null>(null);
  const [hoverSidebarListId, setHoverSidebarListId] = useState<string | null>(null);

  const todayKey = useMemo(() => localTodayDateKey(), []);

  const refresh = useCallback(async () => {
    try {
      const payload = await backend.bootstrap();
      setBootstrap(payload);
      setErrorMsg("");
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  }, [backend]);

  useEffect(() => {
    void refresh();
    return backend.subscribe(() => {
      void refresh();
    });
  }, [backend, refresh]);

  // Seed checked lists on first load or clean up deleted list IDs.
  useEffect(() => {
    if (bootstrap.lists.length === 0) return;
    const validIds = new Set(bootstrap.lists.map((l) => l.id));
    setCheckedListIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id));
      if (filtered.length > 0) {
        if (filtered.length !== prev.length) {
          saveJsonPref(CHECKED_LISTS_PREF_KEY, filtered);
        }
        return filtered;
      }
      if (
        prev.length === 0 &&
        typeof localStorage !== "undefined" &&
        localStorage.getItem(CHECKED_LISTS_PREF_KEY) === null
      ) {
        const googleLists = bootstrap.lists.filter((l) => l.provider === PROVIDER_GOOGLE);
        const initial =
          googleLists.length > 0
            ? googleLists.slice(0, 3).map((l) => l.id)
            : [bootstrap.lists[0].id];
        saveJsonPref(CHECKED_LISTS_PREF_KEY, initial);
        return initial;
      }
      return filtered;
    });
  }, [bootstrap.lists]);

  const googleAccounts = useMemo(
    () => bootstrap.accounts.filter((a) => a.provider === PROVIDER_GOOGLE),
    [bootstrap.accounts],
  );

  const accountMissingTasksScope = useMemo(
    () =>
      googleAccounts.find(
        (a) =>
          !a.hasTasksScope ||
          a.status === "missing_tasks_scope" ||
          a.status === "reauth_required",
      ) ?? null,
    [googleAccounts],
  );

  const checkedListSet = useMemo(() => new Set(checkedListIds), [checkedListIds]);

  const visibleLists = useMemo(
    () => bootstrap.lists.filter((l) => checkedListSet.has(l.id)),
    [bootstrap.lists, checkedListSet],
  );

  const treesByListId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildTaskTree>>();
    for (const list of bootstrap.lists) {
      map.set(list.id, buildTaskTree(bootstrap.tasks, list.id, collapsedIds, searchQuery));
    }
    return map;
  }, [bootstrap.lists, bootstrap.tasks, collapsedIds, searchQuery]);

  const activeCountsByList = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of bootstrap.tasks) {
      if (t.status !== "completed") {
        counts.set(t.listId, (counts.get(t.listId) ?? 0) + 1);
      }
    }
    return counts;
  }, [bootstrap.tasks]);

  const toggleListChecked = (id: string) => {
    setCheckedListIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      saveJsonPref(CHECKED_LISTS_PREF_KEY, next);
      return next;
    });
  };

  const toggleSidebar = () => {
    const next = !sidebarOpen;
    setSidebarOpen(next);
    saveJsonPref(SIDEBAR_OPEN_PREF_KEY, next);
  };

  const toggleCollapse = (parentId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  };

  const openComposerForList = (listId: string) => {
    setAddingListId(listId);
    setComposerTitle("");
    setComposerNotes("");
    setComposerDueDate(null);
    setComposerDueTime(null);
  };

  const handleCreateList = async (accountId: string) => {
    const title = newListTitle.trim();
    if (!title) return;
    setErrorMsg("");
    try {
      const created = await backend.createList({ accountId, title });
      setNewListTitle("");
      setCreatingListAccount(null);
      setCheckedListIds((prev) => {
        const next = prev.includes(created.id) ? prev : [...prev, created.id];
        saveJsonPref(CHECKED_LISTS_PREF_KEY, next);
        return next;
      });
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleRenameList = async (id: string, title: string) => {
    setErrorMsg("");
    try {
      await backend.updateList(id, { title });
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleDeleteList = async (id: string) => {
    setErrorMsg("");
    try {
      await backend.deleteList(id);
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleSubmitComposer = async (listId: string) => {
    const title = composerTitle.trim();
    if (!title) return;
    setErrorMsg("");
    try {
      await backend.createTask({
        listId,
        title,
        notes: composerNotes.trim() || null,
        dueDate: composerDueDate,
        dueTime: composerDueTime,
        parentId: null,
        previousTaskId: null,
      });
      setComposerTitle("");
      setComposerNotes("");
      setComposerDueDate(null);
      setComposerDueTime(null);
      setAddingListId(null);
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleCreateSubtask = async (listId: string, parentId: string) => {
    const title = subtaskTitle.trim();
    if (!title) return;
    setErrorMsg("");
    try {
      const tree = treesByListId.get(listId);
      const siblings = (tree?.activeTasks ?? [])
        .filter((t) => t.parentId === parentId)
        .sort(compareTasksOrder);
      const lastSibling = siblings.length > 0 ? siblings[siblings.length - 1].id : null;
      await backend.createTask({
        listId,
        title,
        parentId,
        previousTaskId: lastSibling,
      });
      setSubtaskTitle("");
      setAddingSubtaskFor(null);
      setCollapsedIds((prev) => {
        if (!prev.has(parentId)) return prev;
        const next = new Set(prev);
        next.delete(parentId);
        return next;
      });
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleToggleTaskStatus = async (task: TaskItem) => {
    setErrorMsg("");
    try {
      const nextStatus = task.status === "completed" ? "needsAction" : "completed";
      if (expandedTaskId === task.id && nextStatus === "completed") {
        setExpandedTaskId(null);
      }
      await backend.updateTask(task.id, { status: nextStatus });
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleMoveTask = useCallback(
    async (req: TaskMoveRequest) => {
      setErrorMsg("");
      try {
        await backend.moveTask(req);
        await refresh();
      } catch (err) {
        setErrorMsg(String(err));
      }
    },
    [backend, refresh],
  );

  const handleIndentUnderPrevious = async (listId: string, row: FlatTaskRow) => {
    const tree = treesByListId.get(listId);
    if (!tree || row.depth === 1 || row.totalChildCount > 0) return;
    const idx = tree.flatActiveRows.findIndex((r) => r.task.id === row.task.id);
    if (idx <= 0) return;
    let prevRoot: FlatTaskRow | null = null;
    for (let i = idx - 1; i >= 0; i -= 1) {
      if (tree.flatActiveRows[i].depth === 0) {
        prevRoot = tree.flatActiveRows[i];
        break;
      }
    }
    if (!prevRoot) return;
    const siblings = tree.activeTasks
      .filter((t) => t.parentId === prevRoot!.task.id)
      .sort(compareTasksOrder);
    const lastSibling = siblings.length > 0 ? siblings[siblings.length - 1].id : null;
    setCollapsedIds((prev) => {
      if (!prev.has(prevRoot!.task.id)) return prev;
      const next = new Set(prev);
      next.delete(prevRoot!.task.id);
      return next;
    });
    await handleMoveTask({
      taskId: row.task.id,
      parentId: prevRoot.task.id,
      previousTaskId: lastSibling,
    });
  };

  const handlePromoteToRoot = async (row: FlatTaskRow) => {
    if (row.depth === 0 || !row.parentId) return;
    await handleMoveTask({
      taskId: row.task.id,
      parentId: null,
      previousTaskId: row.parentId,
    });
  };

  const handleDeleteTask = async (id: string) => {
    setErrorMsg("");
    try {
      await backend.deleteTask(id);
      if (expandedTaskId === id) setExpandedTaskId(null);
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleClearCompleted = async (listId: string) => {
    setErrorMsg("");
    try {
      await backend.clearCompleted(listId);
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const evaluatePointerDrop = useCallback(
    (drag: ActivePointerDrag) => {
      // 1. Check sidebar list hover first
      let matchedSidebarListId: string | null = null;
      for (const [listId, el] of sidebarListRefs.current.entries()) {
        if (listId === drag.sourceListId) continue;
        const listObj = bootstrap.lists.find((l) => l.id === listId);
        if (!listObj || listObj.accountId !== drag.accountId) continue;
        const rect = el.getBoundingClientRect();
        if (
          drag.clientX >= rect.left &&
          drag.clientX <= rect.right &&
          drag.clientY >= rect.top &&
          drag.clientY <= rect.bottom
        ) {
          matchedSidebarListId = listId;
          break;
        }
      }
      setHoverSidebarListId(matchedSidebarListId);
      if (matchedSidebarListId) {
        setBoardDrop(null);
        return;
      }

      // 2. Find which board column the cursor is over (same account)
      let hoveredListId: string | null = null;
      for (const list of visibleLists) {
        if (list.accountId !== drag.accountId) continue;
        const colEl = columnRefs.current.get(list.id);
        if (!colEl) continue;
        const rect = colEl.getBoundingClientRect();
        if (
          drag.clientX >= rect.left &&
          drag.clientX <= rect.right &&
          drag.clientY >= rect.top &&
          drag.clientY <= rect.bottom
        ) {
          hoveredListId = list.id;
          break;
        }
      }

      if (!hoveredListId) {
        setBoardDrop(null);
        return;
      }

      const bodyEl = columnBodyRefs.current.get(hoveredListId);
      const tree = treesByListId.get(hoveredListId);
      if (!bodyEl || !tree) {
        setBoardDrop(null);
        return;
      }

      const bodyRect = bodyEl.getBoundingClientRect();
      const scale = bodyEl.offsetWidth > 0 ? bodyRect.width / bodyEl.offsetWidth : 1;
      const rows = tree.flatActiveRows;

      let rawGapIndex = 0;
      for (let i = 0; i < rows.length; i += 1) {
        const el = rowRefs.current.get(rows[i].task.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        if (drag.clientY > mid) {
          rawGapIndex = i + 1;
        }
      }

      const indentThresholdX = bodyRect.left + 58 * scale;
      const indented =
        drag.clientX >= indentThresholdX ||
        (hoveredListId === drag.sourceListId && drag.clientX - drag.startX >= 28 * scale);

      const draggedActiveTasks =
        hoveredListId === drag.sourceListId
          ? tree.activeTasks
          : [
              ...tree.activeTasks,
              ...bootstrap.tasks.filter(
                (t) => t.parentId === drag.taskId && t.status !== "completed",
              ),
            ];

      const target = resolveDropTarget({
        rows,
        activeTasks: draggedActiveTasks,
        draggedTaskId: drag.taskId,
        rawGapIndex,
        indented,
      });

      let lineTop = 0;
      if (rows.length > 0) {
        if (target.gapIndex === 0) {
          const firstEl = rowRefs.current.get(rows[0].task.id);
          lineTop = firstEl ? (firstEl.getBoundingClientRect().top - bodyRect.top) / scale : 0;
        } else if (target.gapIndex >= rows.length) {
          const lastEl = rowRefs.current.get(rows[rows.length - 1].task.id);
          lineTop = lastEl ? (lastEl.getBoundingClientRect().bottom - bodyRect.top) / scale : 0;
        } else {
          const aboveEl = rowRefs.current.get(rows[target.gapIndex - 1].task.id);
          const belowEl = rowRefs.current.get(rows[target.gapIndex].task.id);
          if (aboveEl && belowEl) {
            const midScreen =
              (aboveEl.getBoundingClientRect().bottom + belowEl.getBoundingClientRect().top) / 2;
            lineTop = (midScreen - bodyRect.top) / scale;
          }
        }
      }

      setBoardDrop({
        targetListId: hoveredListId,
        target,
        lineTop,
      });
    },
    [bootstrap.lists, bootstrap.tasks, treesByListId, visibleLists],
  );

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      const current = pointerDragRef.current;
      if (!current) return;
      const dist = Math.hypot(e.clientX - current.startX, e.clientY - current.startY);
      const active = current.active || dist >= 5;
      const updated: ActivePointerDrag = {
        ...current,
        clientX: e.clientX,
        clientY: e.clientY,
        active,
      };
      pointerDragRef.current = updated;
      if (!active) return;
      setActiveDrag(updated);
      evaluatePointerDrop(updated);
    };

    const handleUp = () => {
      const current = pointerDragRef.current;
      if (!current) return;
      pointerDragRef.current = null;
      const wasActive = current.active;
      const finalSidebarList = hoverSidebarListId;
      const finalBoardDrop = boardDrop;

      setActiveDrag(null);
      setBoardDrop(null);
      setHoverSidebarListId(null);

      if (!wasActive) return;

      if (finalSidebarList) {
        void handleMoveTask({
          taskId: current.taskId,
          destinationListId: finalSidebarList,
          parentId: null,
          previousTaskId: null,
        });
        return;
      }

      if (finalBoardDrop && finalBoardDrop.target.valid) {
        const destListId =
          finalBoardDrop.targetListId !== current.sourceListId
            ? finalBoardDrop.targetListId
            : null;
        if (
          !isSameMovePosition(
            bootstrap.tasks,
            current.taskId,
            finalBoardDrop.target,
            destListId,
          )
        ) {
          if (finalBoardDrop.target.depth === 1 && finalBoardDrop.target.parentId) {
            const pid = finalBoardDrop.target.parentId;
            setCollapsedIds((prev) => {
              if (!prev.has(pid)) return prev;
              const next = new Set(prev);
              next.delete(pid);
              return next;
            });
          }
          void handleMoveTask({
            taskId: current.taskId,
            destinationListId: destListId,
            parentId: finalBoardDrop.target.parentId,
            previousTaskId: finalBoardDrop.target.previousTaskId,
          });
        }
      }
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [boardDrop, bootstrap.tasks, evaluatePointerDrop, handleMoveTask, hoverSidebarListId]);

  useLayoutEffect(() => {
    if (activeDrag?.active) {
      document.body.classList.add("gt-dragging-body");
      return () => document.body.classList.remove("gt-dragging-body");
    }
    return undefined;
  }, [activeDrag?.active]);

  const startRowDrag = (e: React.PointerEvent<HTMLElement>, row: FlatTaskRow, force = false) => {
    if (e.button !== 0 || searchQuery.trim() !== "") return;
    const target = e.target as HTMLElement;
    if (!force && target.closest("button, input, textarea, a, select, [data-no-drag='true']")) {
      return;
    }
    if (force) {
      e.preventDefault();
      e.stopPropagation();
    }
    const activeChildrenCount = bootstrap.tasks.filter(
      (t) => t.parentId === row.task.id && t.status !== "completed",
    ).length;
    pointerDragRef.current = {
      taskId: row.task.id,
      sourceListId: row.task.listId,
      title: row.task.title,
      hasChildren: activeChildrenCount > 0,
      childCount: activeChildrenCount,
      accountId: row.task.accountId,
      startX: e.clientX,
      startY: e.clientY,
      clientX: e.clientX,
      clientY: e.clientY,
      active: false,
    };
  };

  const renderSidebarAccount = (account: TaskAccount) => {
    const accountLists = bootstrap.lists.filter((l) => l.accountId === account.id);
    const isGoogle = account.provider === PROVIDER_GOOGLE;
    const needsScope =
      isGoogle &&
      (!account.hasTasksScope ||
        account.status === "missing_tasks_scope" ||
        account.status === "reauth_required");

    return (
      <div key={account.id} className="gt-sidebar-account">
        <div className="gt-sidebar-account-head">
          <div className="gt-sidebar-account-name" title={account.email ?? account.displayName}>
            {isGoogle && <Cloud size={12} />}
            <span>{isGoogle ? account.email ?? account.displayName : t("Local lists")}</span>
          </div>
          {isGoogle && (
            <button
              type="button"
              className="gt-mini-icon-btn"
              title={t("Disconnect")}
              onClick={() => void backend.disconnectGoogle(account.id).then(refresh)}
            >
              <Unplug size={12} />
            </button>
          )}
        </div>

        {needsScope && (
          <div className="gt-sidebar-reauth">
            <span>{t("Google Tasks permission needed")}</span>
            <Button
              variant="secondary"
              className="gt-mini-btn"
              onClick={() => setConnectDialogOpen(true)}
            >
              {t("Re-authorize for Tasks")}
            </Button>
          </div>
        )}

        <div className="gt-sidebar-lists">
          {accountLists.map((list) => (
            <SidebarListRow
              key={list.id}
              list={list}
              checked={checkedListSet.has(list.id)}
              activeCount={activeCountsByList.get(list.id) ?? 0}
              dropHighlight={hoverSidebarListId === list.id}
              onToggle={() => toggleListChecked(list.id)}
              onRename={handleRenameList}
              onDelete={handleDeleteList}
              setItemRef={(el) => {
                if (el) sidebarListRefs.current.set(list.id, el);
                else sidebarListRefs.current.delete(list.id);
              }}
            />
          ))}
        </div>

        {creatingListAccount === account.id ? (
          <form
            className="gt-new-list-form"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreateList(account.id);
            }}
          >
            <input
              type="text"
              autoFocus
              placeholder={t("List name")}
              value={newListTitle}
              onChange={(e) => setNewListTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setCreatingListAccount(null);
              }}
            />
            <div className="gt-new-list-actions">
              <Button type="submit" variant="secondary" className="gt-mini-btn">
                {t("Create")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="gt-mini-btn"
                onClick={() => setCreatingListAccount(null)}
              >
                {t("Cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            className="gt-create-list-btn"
            onClick={() => {
              setCreatingListAccount(account.id);
              setNewListTitle("");
            }}
          >
            <Plus size={13} />
            <span>{t("Create new list")}</span>
          </button>
        )}
      </div>
    );
  };

  const syncChipLabel = bootstrap.sync.syncing
    ? t("Syncing…")
    : bootstrap.sync.lastError
      ? bootstrap.sync.lastError
      : bootstrap.sync.pendingOutboxCount > 0
        ? t("{count} pending").replace("{count}", String(bootstrap.sync.pendingOutboxCount))
        : googleAccounts.length > 0
          ? t("Synced")
          : t("Local only");

  return (
    <div className="gt-root">
      <header className="gt-toolbar">
        <div className="gt-toolbar-left">
          <Button
            variant="ghost"
            className={`gt-icon-btn${sidebarOpen ? " active" : ""}`}
            onClick={toggleSidebar}
            title={t("Toggle sidebar")}
            aria-label={t("Toggle sidebar")}
          >
            <PanelLeft size={15} />
          </Button>
          <h1 className="gt-page-title">{t("Tasks")}</h1>
          <div className="gt-search-box">
            <Search size={13} className="gt-search-icon" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("Search tasks...")}
              aria-label={t("Search tasks...")}
            />
            {searchQuery && (
              <button
                type="button"
                className="gt-search-clear"
                onClick={() => setSearchQuery("")}
                aria-label={t("Clear")}
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        <div className="gt-toolbar-right">
          <span
            className={`gt-status-chip${bootstrap.sync.lastError ? " is-error" : bootstrap.sync.syncing ? " is-syncing" : ""}`}
            title={bootstrap.sync.lastError ?? syncChipLabel}
          >
            {bootstrap.sync.syncing && <Loader2 size={12} className="gt-spin" />}
            <span>{syncChipLabel}</span>
          </span>

          {googleAccounts.length > 0 && (
            <Button
              variant="ghost"
              className="gt-icon-btn"
              onClick={() => void backend.syncNow()}
              title={t("Sync now")}
              aria-label={t("Sync now")}
            >
              <RefreshCw size={14} className={bootstrap.sync.syncing ? "gt-spin" : undefined} />
            </Button>
          )}
        </div>
      </header>

      <div className="gt-body">
        {sidebarOpen && (
          <aside className="gt-sidebar">
            <div className="gt-sidebar-scroll">
              <div className="gt-sidebar-section-label">{t("Lists")}</div>
              {bootstrap.accounts.map(renderSidebarAccount)}

              {googleAccounts.length === 0 && (
                <div className="gt-sidebar-connect-card">
                  <button
                    type="button"
                    className="gt-sidebar-connect-btn"
                    onClick={() => setConnectDialogOpen(true)}
                  >
                    <Cloud size={13} />
                    <span>{t("Connect Google account")}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="gt-sidebar-foot">
              <span>{t("Drag to reorder or drag right to make subtask")}</span>
            </div>
          </aside>
        )}

        <main className="gt-board-wrap">
          {accountMissingTasksScope && (
            <div className="gt-scope-banner" role="status">
              <span>
                {t(
                  "Your connected Google account does not yet include Google Tasks permission. Re-authorize to sync your lists and tasks.",
                )}
              </span>
              <Button
                variant="secondary"
                className="gt-mini-btn"
                onClick={() => setConnectDialogOpen(true)}
              >
                {t("Re-authorize for Tasks")}
              </Button>
            </div>
          )}

          {errorMsg && (
            <div className="gt-error-banner" role="alert">
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg("")} aria-label={t("Close")}>
                <X size={13} />
              </button>
            </div>
          )}

          <div
            className="gt-board"
            onClick={(e) => {
              if (e.target === e.currentTarget) setExpandedTaskId(null);
            }}
          >
            {!loading && visibleLists.length === 0 && (
              <div className="gt-board-empty">
                <CheckCircle2 size={24} />
                <p>{t("Select a list from the left to view tasks")}</p>
              </div>
            )}

            {visibleLists.map((list) => {
              const tree = treesByListId.get(list.id) ?? {
                flatActiveRows: [],
                activeTasks: [],
                completedTasks: [],
                activeCount: 0,
                completedCount: 0,
              };
              const isDropColumn = boardDrop?.targetListId === list.id;
              const completedOpen = completedOpenByList[list.id] ?? false;
              const sameAccountLists = bootstrap.lists.filter(
                (l) => l.accountId === list.accountId,
              );
              const singleMode = visibleLists.length === 1;

              return (
                <section
                  key={list.id}
                  ref={(el) => {
                    if (el) columnRefs.current.set(list.id, el);
                    else columnRefs.current.delete(list.id);
                  }}
                  className={`gt-list-column${singleMode ? " is-single" : ""}${isDropColumn && activeDrag?.active ? " is-drag-over" : ""}`}
                >
                  <div className="gt-col-header">
                    {renamingListId === list.id ? (
                      <form
                        className="gt-col-rename-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const trimmed = renamingListTitle.trim();
                          setRenamingListId(null);
                          if (trimmed && trimmed !== list.title) {
                            void handleRenameList(list.id, trimmed);
                          }
                        }}
                      >
                        <input
                          type="text"
                          autoFocus
                          value={renamingListTitle}
                          onChange={(e) => setRenamingListTitle(e.target.value)}
                          onBlur={() => setRenamingListId(null)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setRenamingListId(null);
                          }}
                        />
                      </form>
                    ) : (
                      <h2 className="gt-col-title">{list.title}</h2>
                    )}

                    <Popover
                      open={openColumnMenuId === list.id}
                      onOpenChange={(open) => setOpenColumnMenuId(open ? list.id : null)}
                    >
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className="gt-col-menu-btn"
                          aria-label={list.title}
                        >
                          <MoreVertical size={14} />
                        </button>
                      </PopoverTrigger>
                      <PopoverContent className="gt-task-menu-popover" align="end">
                        <button
                          type="button"
                          className="gt-menu-item"
                          onClick={() => {
                            setOpenColumnMenuId(null);
                            setRenamingListId(list.id);
                            setRenamingListTitle(list.title);
                          }}
                        >
                          <span>{t("Rename list")}</span>
                        </button>
                        {tree.completedCount > 0 && (
                          <button
                            type="button"
                            className="gt-menu-item"
                            onClick={() => {
                              setOpenColumnMenuId(null);
                              void handleClearCompleted(list.id);
                            }}
                          >
                            <span>{t("Clear completed")}</span>
                          </button>
                        )}
                        {!list.isDefault && (
                          <button
                            type="button"
                            className="gt-menu-item is-danger"
                            onClick={() => {
                              setOpenColumnMenuId(null);
                              void handleDeleteList(list.id);
                            }}
                          >
                            <Trash2 size={13} />
                            <span>{t("Delete list")}</span>
                          </button>
                        )}
                      </PopoverContent>
                    </Popover>
                  </div>

                  {addingListId === list.id ? (
                    <form
                      className="gt-inline-composer"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSubmitComposer(list.id);
                      }}
                    >
                      <input
                        type="text"
                        autoFocus
                        className="gt-inline-title-edit"
                        placeholder={t("Add a task...")}
                        value={composerTitle}
                        onChange={(e) => setComposerTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setAddingListId(null);
                        }}
                      />
                      <textarea
                        rows={1}
                        className="gt-inline-notes-edit"
                        placeholder={t("Details")}
                        value={composerNotes}
                        onChange={(e) => setComposerNotes(e.target.value)}
                      />
                      <div className="gt-composer-footer">
                        <DueDateTimePicker
                          dueDate={composerDueDate}
                          dueTime={composerDueTime}
                          todayKey={todayKey}
                          onChange={(d, tm) => {
                            setComposerDueDate(d);
                            setComposerDueTime(tm);
                          }}
                        />
                        <div className="gt-composer-actions">
                          <Button
                            type="button"
                            variant="ghost"
                            className="gt-mini-btn"
                            onClick={() => setAddingListId(null)}
                          >
                            {t("Cancel")}
                          </Button>
                          <Button
                            type="submit"
                            variant="secondary"
                            className="gt-mini-btn gt-primary-chip-btn"
                            disabled={!composerTitle.trim()}
                          >
                            {t("Add task")}
                          </Button>
                        </div>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="gt-add-task-trigger"
                      onClick={() => openComposerForList(list.id)}
                    >
                      <ListPlus size={15} />
                      <span>{t("Add a task")}</span>
                    </button>
                  )}

                  <div className="gt-col-scroll">
                    <div
                      ref={(el) => {
                        if (el) columnBodyRefs.current.set(list.id, el);
                        else columnBodyRefs.current.delete(list.id);
                      }}
                      className="gt-task-list"
                    >
                      {isDropColumn && boardDrop && !hoverSidebarListId && (
                        <div
                          className={`gt-drop-indicator${boardDrop.target.depth === 1 ? " is-indented" : ""}${boardDrop.target.reason === "parent_has_children" ? " is-restricted" : ""}`}
                          style={{ top: `${boardDrop.lineTop}px` }}
                        >
                          <span className="gt-drop-dot" />
                          <span className="gt-drop-line" />
                          {boardDrop.target.depth === 1 && boardDrop.target.targetParentTitle && (
                            <span className="gt-drop-badge">
                              {t("Subtask of {title}").replace(
                                "{title}",
                                boardDrop.target.targetParentTitle,
                              )}
                            </span>
                          )}
                          {boardDrop.target.reason === "parent_has_children" && (
                            <span className="gt-drop-badge is-warn">
                              {t("Tasks with subtasks stay at top level")}
                            </span>
                          )}
                        </div>
                      )}

                      {tree.flatActiveRows.length === 0 && addingListId !== list.id && (
                        <div className="gt-col-empty">
                          {searchQuery ? (
                            <p className="gt-col-empty-sub">{t("No matching tasks")}</p>
                          ) : (
                            <>
                              <CheckCircle2 size={28} className="gt-col-empty-icon" />
                              <p className="gt-col-empty-title">{t("All tasks complete")}</p>
                              <p className="gt-col-empty-sub">{t("Nice work!")}</p>
                            </>
                          )}
                        </div>
                      )}

                      {tree.flatActiveRows.map((row, idx) => {
                        const activeChildCount = tree.activeTasks.filter(
                          (t) => t.parentId === row.task.id,
                        ).length;
                        const isDraggingSelf =
                          !!activeDrag?.active &&
                          (activeDrag.taskId === row.task.id || row.parentId === activeDrag.taskId);
                        const isDropParentTarget =
                          !!activeDrag?.active &&
                          isDropColumn &&
                          boardDrop?.target.depth === 1 &&
                          boardDrop.target.parentId === row.task.id;
                        const canIndent =
                          row.depth === 0 &&
                          activeChildCount === 0 &&
                          idx > 0 &&
                          searchQuery.trim() === "";

                        return (
                          <InlineTaskRow
                            key={row.task.id}
                            row={row}
                            expanded={expandedTaskId === row.task.id}
                            focusField={expandedTaskId === row.task.id ? expandedFocusField : null}
                            activeChildCount={activeChildCount}
                            isDraggingSelf={isDraggingSelf}
                            isDropParentTarget={isDropParentTarget}
                            canIndent={canIndent}
                            todayKey={todayKey}
                            sameAccountLists={sameAccountLists}
                            addingSubtask={addingSubtaskFor === row.task.id}
                            subtaskDraft={subtaskTitle}
                            onSubtaskDraftChange={setSubtaskTitle}
                            onCancelSubtask={() => setAddingSubtaskFor(null)}
                            onSubmitSubtask={() => void handleCreateSubtask(list.id, row.task.id)}
                            onStartAddingSubtask={() => {
                              setAddingSubtaskFor(row.task.id);
                              setSubtaskTitle("");
                            }}
                            onExpand={(field) => {
                              setExpandedTaskId(row.task.id);
                              setExpandedFocusField(field);
                            }}
                            onToggleCollapse={() => toggleCollapse(row.task.id)}
                            onToggleStatus={() => void handleToggleTaskStatus(row.task)}
                            onUpdateTask={async (patch) => {
                              await backend.updateTask(row.task.id, patch);
                              await refresh();
                            }}
                            onIndent={() => void handleIndentUnderPrevious(list.id, row)}
                            onPromote={() => void handlePromoteToRoot(row)}
                            onMoveToList={(destId) =>
                              void handleMoveTask({
                                taskId: row.task.id,
                                destinationListId: destId,
                                parentId: null,
                                previousTaskId: null,
                              })
                            }
                            onDelete={() => void handleDeleteTask(row.task.id)}
                            onStartDrag={(e, force) => startRowDrag(e, row, force)}
                            setRowRef={(el) => {
                              if (el) rowRefs.current.set(row.task.id, el);
                              else rowRefs.current.delete(row.task.id);
                            }}
                          />
                        );
                      })}
                    </div>

                    <div className="gt-completed-section">
                      <div className="gt-completed-header">
                        <button
                          type="button"
                          className={`gt-completed-toggle${tree.completedTasks.length === 0 ? " is-empty" : ""}`}
                          disabled={tree.completedTasks.length === 0}
                          onClick={() =>
                            setCompletedOpenByList((prev) => ({
                              ...prev,
                              [list.id]: !completedOpen,
                            }))
                          }
                        >
                          {completedOpen && tree.completedTasks.length > 0 ? (
                            <ChevronDown size={13} />
                          ) : (
                            <ChevronRight size={13} />
                          )}
                          <span>
                            {t("Completed")} ({tree.completedCount})
                          </span>
                        </button>
                      </div>

                      {completedOpen && tree.completedTasks.length > 0 && (
                        <div className="gt-completed-list">
                          {tree.completedTasks.map((task) => (
                            <div key={task.id} className="gt-completed-row">
                              <button
                                type="button"
                                className="gt-check-circle is-checked"
                                aria-label={t("Mark incomplete")}
                                onClick={() => void handleToggleTaskStatus(task)}
                              >
                                <Check size={10} strokeWidth={2.8} />
                              </button>
                              <span className="gt-completed-title">{task.title}</span>
                              <button
                                type="button"
                                className="gt-completed-delete"
                                title={t("Delete task")}
                                onClick={() => void handleDeleteTask(task.id)}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              );
            })}
          </div>
        </main>
      </div>

      {activeDrag?.active && (
        <div
          className="gt-drag-ghost"
          style={{
            left: `${activeDrag.clientX + 12}px`,
            top: `${activeDrag.clientY + 12}px`,
          }}
        >
          <span className="gt-drag-ghost-title">{activeDrag.title}</span>
          {activeDrag.hasChildren && (
            <span className="gt-drag-ghost-count">+{activeDrag.childCount}</span>
          )}
          {hoverSidebarListId && (
            <span className="gt-drag-ghost-dest">
              {t("Move to {title}").replace(
                "{title}",
                bootstrap.lists.find((l) => l.id === hoverSidebarListId)?.title ?? "",
              )}
            </span>
          )}
        </div>
      )}

      <TasksGoogleConnectDialog
        open={connectDialogOpen}
        supportsOAuth={backend.supportsGoogleOAuth}
        bootstrap={bootstrap}
        onSaveConfig={async (clientId, clientSecret) => {
          const next = await backend.saveGoogleOAuthConfig(clientId, clientSecret);
          setBootstrap(next);
        }}
        onClearConfig={async () => {
          const next = await backend.clearGoogleOAuthConfig();
          setBootstrap(next);
        }}
        onConnect={async () => {
          const next = await backend.connectGoogle();
          setBootstrap(next);
        }}
        onCancelConnect={() => backend.cancelGoogleConnect()}
        onClose={() => setConnectDialogOpen(false)}
      />
    </div>
  );
}
