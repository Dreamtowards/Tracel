import { useI18n } from "@tracel/timeline";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  CornerDownRight,
  GripVertical,
  IndentDecrease,
  IndentIncrease,
  ListTodo,
  Loader2,
  MoreHorizontal,
  PanelLeft,
  Pencil,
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
  LOCAL_ACCOUNT_ID,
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

const SELECTED_LIST_PREF_KEY = "tracel.tasks.selectedListId";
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

function readPref(key: string, fallback: string): string {
  try {
    if (typeof localStorage === "undefined") return fallback;
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function savePref(key: string, value: string) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
  } catch {
    // ignore
  }
}

function ListItemRow({
  list,
  activeCount,
  selected,
  dropHighlight,
  onSelect,
  onRename,
  onDelete,
  setItemRef,
}: {
  list: TaskList;
  activeCount: number;
  selected: boolean;
  dropHighlight: boolean;
  onSelect: () => void;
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
      className={`gt-list-item${selected ? " is-selected" : ""}${dropHighlight ? " is-drop-target" : ""}`}
    >
      <button
        type="button"
        className="gt-list-btn"
        onClick={onSelect}
        title={list.title}
      >
        <ListTodo size={14} className="gt-list-icon" />
        <span className="gt-list-title">{list.title}</span>
        {dropHighlight ? (
          <span className="gt-list-drop-pill">{t("Move to list")}</span>
        ) : (
          <span className="gt-list-count">{activeCount}</span>
        )}
      </button>

      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="gt-list-more"
            aria-label={list.title}
          >
            <MoreHorizontal size={13} />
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

export default function TasksView({ backend }: { backend: TasksBackend }) {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const taskListBodyRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const listItemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const [bootstrap, setBootstrap] = useState<TasksBootstrapPayload>(EMPTY_BOOTSTRAP);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(
    () => readPref(SIDEBAR_OPEN_PREF_KEY, "true") !== "false",
  );
  const [selectedListId, setSelectedListId] = useState<string>(() =>
    readPref(SELECTED_LIST_PREF_KEY, ""),
  );
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [completedOpen, setCompletedOpen] = useState(true);
  const [connectDialogOpen, setConnectDialogOpen] = useState(false);

  // Quick-add form state
  const [quickTitle, setQuickTitle] = useState("");
  const [quickDueDate, setQuickDueDate] = useState("");
  const [quickNotes, setQuickNotes] = useState("");
  const [quickNotesOpen, setQuickNotesOpen] = useState(false);

  // Inline subtask creation state
  const [addingSubtaskFor, setAddingSubtaskFor] = useState<string | null>(null);
  const [subtaskTitle, setSubtaskTitle] = useState("");

  // Inline new list state per account
  const [creatingListAccount, setCreatingListAccount] = useState<string | null>(null);
  const [newListTitle, setNewListTitle] = useState("");

  // Inline title rename in list
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskTitle, setEditingTaskTitle] = useState("");

  // Inspector detail draft
  const [detailTitle, setDetailTitle] = useState("");
  const [detailNotes, setDetailNotes] = useState("");
  const [detailDue, setDetailDue] = useState("");

  // Drag & drop state
  const pointerDragRef = useRef<ActivePointerDrag | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActivePointerDrag | null>(null);
  const [dropTarget, setDropTarget] = useState<TaskDropTarget | null>(null);
  const [hoverListId, setHoverListId] = useState<string | null>(null);
  const [dropLineTop, setDropLineTop] = useState<number | null>(null);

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

  // Keep selectedListId valid as lists change (prefer Google default list when available).
  useEffect(() => {
    if (bootstrap.lists.length === 0) return;
    if (bootstrap.lists.some((l) => l.id === selectedListId)) return;
    const preferred =
      bootstrap.lists.find((l) => l.provider === PROVIDER_GOOGLE) ?? bootstrap.lists[0];
    if (preferred) {
      setSelectedListId(preferred.id);
      savePref(SELECTED_LIST_PREF_KEY, preferred.id);
    }
  }, [bootstrap.lists, selectedListId]);

  const activeList = useMemo(
    () => bootstrap.lists.find((l) => l.id === selectedListId) ?? bootstrap.lists[0] ?? null,
    [bootstrap.lists, selectedListId],
  );

  const activeAccount = useMemo(
    () =>
      activeList
        ? bootstrap.accounts.find((a) => a.id === activeList.accountId) ?? null
        : null,
    [bootstrap.accounts, activeList],
  );

  const googleAccounts = useMemo(
    () => bootstrap.accounts.filter((a) => a.provider === PROVIDER_GOOGLE),
    [bootstrap.accounts],
  );

  const accountMissingTasksScope = useMemo(
    () =>
      googleAccounts.find(
        (a) => !a.hasTasksScope || a.status === "missing_tasks_scope" || a.status === "reauth_required",
      ) ?? null,
    [googleAccounts],
  );

  const activeCountsByList = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of bootstrap.tasks) {
      if (t.status !== "completed") {
        counts.set(t.listId, (counts.get(t.listId) ?? 0) + 1);
      }
    }
    return counts;
  }, [bootstrap.tasks]);

  const tree = useMemo(() => {
    if (!activeList) {
      return {
        flatActiveRows: [] as FlatTaskRow[],
        activeTasks: [] as TaskItem[],
        completedTasks: [] as TaskItem[],
        activeCount: 0,
        completedCount: 0,
      };
    }
    return buildTaskTree(bootstrap.tasks, activeList.id, collapsedIds, searchQuery);
  }, [bootstrap.tasks, activeList, collapsedIds, searchQuery]);

  const selectedTask = useMemo(
    () =>
      selectedTaskId
        ? bootstrap.tasks.find((t) => t.id === selectedTaskId) ?? null
        : null,
    [bootstrap.tasks, selectedTaskId],
  );

  useEffect(() => {
    if (!selectedTask) {
      setDetailTitle("");
      setDetailNotes("");
      setDetailDue("");
      return;
    }
    setDetailTitle(selectedTask.title);
    setDetailNotes(selectedTask.notes ?? "");
    setDetailDue(selectedTask.dueDate ?? "");
  }, [selectedTask?.id, selectedTask?.title, selectedTask?.notes, selectedTask?.dueDate]);

  const sameAccountLists = useMemo(() => {
    if (!selectedTask) return [];
    return bootstrap.lists.filter((l) => l.accountId === selectedTask.accountId);
  }, [bootstrap.lists, selectedTask]);

  const selectList = (id: string) => {
    setSelectedListId(id);
    setSelectedTaskId(null);
    setAddingSubtaskFor(null);
    savePref(SELECTED_LIST_PREF_KEY, id);
  };

  const toggleSidebar = () => {
    const next = !sidebarOpen;
    setSidebarOpen(next);
    savePref(SIDEBAR_OPEN_PREF_KEY, String(next));
  };

  const toggleCollapse = (parentId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  };

  const handleCreateList = async (accountId: string) => {
    const title = newListTitle.trim();
    if (!title) return;
    setErrorMsg("");
    try {
      const created = await backend.createList({ accountId, title });
      setNewListTitle("");
      setCreatingListAccount(null);
      await refresh();
      selectList(created.id);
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

  const handleQuickCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeList) return;
    const title = quickTitle.trim();
    if (!title) return;
    setErrorMsg("");
    try {
      await backend.createTask({
        listId: activeList.id,
        title,
        notes: quickNotes.trim() || null,
        dueDate: quickDueDate || null,
        parentId: null,
        previousTaskId: null,
      });
      setQuickTitle("");
      setQuickDueDate("");
      setQuickNotes("");
      setQuickNotesOpen(false);
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleCreateSubtask = async (parentId: string) => {
    if (!activeList) return;
    const title = subtaskTitle.trim();
    if (!title) return;
    setErrorMsg("");
    try {
      const siblings = tree.activeTasks
        .filter((t) => t.parentId === parentId)
        .sort(compareTasksOrder);
      const lastSibling = siblings.length > 0 ? siblings[siblings.length - 1].id : null;
      await backend.createTask({
        listId: activeList.id,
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
      await backend.updateTask(task.id, { status: nextStatus });
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleCommitTitleEdit = async (taskId: string) => {
    const trimmed = editingTaskTitle.trim();
    setEditingTaskId(null);
    if (!trimmed) return;
    const existing = bootstrap.tasks.find((t) => t.id === taskId);
    if (!existing || existing.title === trimmed) return;
    setErrorMsg("");
    try {
      await backend.updateTask(taskId, { title: trimmed });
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

  const handleIndentUnderPrevious = async (row: FlatTaskRow) => {
    if (row.depth === 1 || row.totalChildCount > 0) return;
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
      if (selectedTaskId === id) setSelectedTaskId(null);
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleClearCompleted = async () => {
    if (!activeList) return;
    setErrorMsg("");
    try {
      await backend.clearCompleted(activeList.id);
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleSaveDetails = async () => {
    if (!selectedTask) return;
    const trimmedTitle = detailTitle.trim();
    if (!trimmedTitle) return;
    setErrorMsg("");
    try {
      await backend.updateTask(selectedTask.id, {
        title: trimmedTitle,
        notes: detailNotes.trim() || null,
        dueDate: detailDue || null,
      });
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  // Pointer-based drag-and-drop calculation for parent-child structure & cross-list moves.
  const evaluatePointerDrop = useCallback(
    (drag: ActivePointerDrag) => {
      const listRect = taskListBodyRef.current?.getBoundingClientRect();
      if (!listRect) return;

      // 1. Check if pointer is hovering over a sidebar List for cross-list drop.
      let matchedListId: string | null = null;
      for (const [listId, el] of listItemRefs.current.entries()) {
        if (listId === activeList?.id) continue;
        const listObj = bootstrap.lists.find((l) => l.id === listId);
        if (!listObj || listObj.accountId !== drag.accountId) continue;
        const rect = el.getBoundingClientRect();
        if (
          drag.clientX >= rect.left &&
          drag.clientX <= rect.right &&
          drag.clientY >= rect.top &&
          drag.clientY <= rect.bottom
        ) {
          matchedListId = listId;
          break;
        }
      }
      setHoverListId(matchedListId);
      if (matchedListId) {
        setDropTarget(null);
        setDropLineTop(null);
        return;
      }

      const scale =
        taskListBodyRef.current && taskListBodyRef.current.offsetWidth > 0
          ? listRect.width / taskListBodyRef.current.offsetWidth
          : 1;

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

      // Indenting triggers when dragging into the child column (>= 62px from list left)
      // or dragging significantly rightward relative to drag start (>= 28px).
      const indentThresholdX = listRect.left + 62 * scale;
      const indented =
        drag.clientX >= indentThresholdX || drag.clientX - drag.startX >= 28 * scale;

      const target = resolveDropTarget({
        rows,
        activeTasks: tree.activeTasks,
        draggedTaskId: drag.taskId,
        rawGapIndex,
        indented,
      });
      setDropTarget(target);

      // Compute exact Y offset inside taskListBodyRef for the drop line.
      let topPx = 0;
      if (rows.length > 0) {
        if (target.gapIndex === 0) {
          const firstEl = rowRefs.current.get(rows[0].task.id);
          topPx = firstEl ? (firstEl.getBoundingClientRect().top - listRect.top) / scale : 0;
        } else if (target.gapIndex >= rows.length) {
          const lastEl = rowRefs.current.get(rows[rows.length - 1].task.id);
          topPx = lastEl ? (lastEl.getBoundingClientRect().bottom - listRect.top) / scale : 0;
        } else {
          const aboveEl = rowRefs.current.get(rows[target.gapIndex - 1].task.id);
          const belowEl = rowRefs.current.get(rows[target.gapIndex].task.id);
          if (aboveEl && belowEl) {
            const midScreen =
              (aboveEl.getBoundingClientRect().bottom + belowEl.getBoundingClientRect().top) / 2;
            topPx = (midScreen - listRect.top) / scale;
          }
        }
      }
      setDropLineTop(topPx);
    },
    [activeList?.id, bootstrap.lists, tree.activeTasks, tree.flatActiveRows],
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
      const finalHoverList = hoverListId;
      const finalDrop = dropTarget;

      setActiveDrag(null);
      setDropTarget(null);
      setHoverListId(null);
      setDropLineTop(null);

      if (!wasActive) return;

      if (finalHoverList) {
        void handleMoveTask({
          taskId: current.taskId,
          destinationListId: finalHoverList,
          parentId: null,
          previousTaskId: null,
        });
        return;
      }

      if (
        finalDrop &&
        finalDrop.valid &&
        !isSameMovePosition(tree.activeTasks, current.taskId, finalDrop)
      ) {
        if (finalDrop.depth === 1 && finalDrop.parentId) {
          const targetParentId = finalDrop.parentId;
          setCollapsedIds((prev) => {
            if (!prev.has(targetParentId)) return prev;
            const next = new Set(prev);
            next.delete(targetParentId);
            return next;
          });
        }
        void handleMoveTask({
          taskId: current.taskId,
          parentId: finalDrop.parentId,
          previousTaskId: finalDrop.previousTaskId,
        });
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
  }, [dropTarget, evaluatePointerDrop, handleMoveTask, hoverListId, tree.activeTasks]);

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
    const activeChildrenCount = tree.activeTasks.filter(
      (t) => t.parentId === row.task.id,
    ).length;
    pointerDragRef.current = {
      taskId: row.task.id,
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

  const renderAccountSection = (account: TaskAccount) => {
    const accountLists = bootstrap.lists.filter((l) => l.accountId === account.id);
    const isGoogle = account.provider === PROVIDER_GOOGLE;
    const needsScope =
      isGoogle &&
      (!account.hasTasksScope ||
        account.status === "missing_tasks_scope" ||
        account.status === "reauth_required");

    return (
      <div key={account.id} className="gt-account-section">
        <div className="gt-account-header">
          <div className="gt-account-title">
            {isGoogle && <Cloud size={12} />}
            <span title={account.email ?? account.displayName}>
              {isGoogle ? account.email ?? account.displayName : t("Local lists")}
            </span>
          </div>
          <div className="gt-account-actions">
            <button
              type="button"
              className="gt-mini-icon-btn"
              title={t("New list")}
              onClick={() => {
                setCreatingListAccount(account.id);
                setNewListTitle("");
              }}
            >
              <Plus size={13} />
            </button>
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
        </div>

        {needsScope && (
          <div className="gt-account-warning">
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

        <div className="gt-list-group">
          {accountLists.map((list) => (
            <ListItemRow
              key={list.id}
              list={list}
              activeCount={activeCountsByList.get(list.id) ?? 0}
              selected={activeList?.id === list.id}
              dropHighlight={hoverListId === list.id}
              onSelect={() => selectList(list.id)}
              onRename={handleRenameList}
              onDelete={handleDeleteList}
              setItemRef={(el) => {
                if (el) listItemRefs.current.set(list.id, el);
                else listItemRefs.current.delete(list.id);
              }}
            />
          ))}
        </div>

        {creatingListAccount === account.id && (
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
    <div ref={rootRef} className="gt-root">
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
          <div className="gt-heading-group">
            <h1 className="gt-page-title">{activeList ? activeList.title : t("Google Tasks")}</h1>
            {activeList && (
              <span className="gt-count-chip">
                {tree.activeCount}
                {tree.completedCount > 0 ? ` / ${tree.activeCount + tree.completedCount}` : ""}
              </span>
            )}
          </div>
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

          <Button
            variant="secondary"
            className="gt-connect-btn"
            onClick={() => setConnectDialogOpen(true)}
          >
            <Cloud size={13} />
            <span>
              {googleAccounts.length > 0
                ? googleAccounts[0].email ?? t("Google Tasks")
                : t("Connect Google Tasks")}
            </span>
          </Button>
        </div>
      </header>

      <div className="gt-body">
        {sidebarOpen && (
          <aside className="gt-sidebar">
            <div className="gt-sidebar-head">
              <span className="gt-sidebar-label">{t("Task lists")}</span>
            </div>
            <div className="gt-sidebar-scroll">
              {bootstrap.accounts.map(renderAccountSection)}
              {googleAccounts.length === 0 && (
                <div className="gt-sidebar-connect-card">
                  <p>{t("Connect Google Tasks")}</p>
                  <Button
                    variant="secondary"
                    className="gt-mini-btn"
                    onClick={() => setConnectDialogOpen(true)}
                  >
                    <Cloud size={12} />
                    <span>{t("Sign in with Google")}</span>
                  </Button>
                </div>
              )}
            </div>
            <div className="gt-sidebar-foot">
              <span>{t("Drag to reorder or drag right to make subtask")}</span>
            </div>
          </aside>
        )}

        <main className="gt-main">
          {accountMissingTasksScope && activeAccount?.id === accountMissingTasksScope.id && (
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

          {activeList && (
            <form className="gt-quick-add" onSubmit={(e) => void handleQuickCreateTask(e)}>
              <div className="gt-quick-add-row">
                <Plus size={15} className="gt-quick-plus" />
                <input
                  type="text"
                  value={quickTitle}
                  onChange={(e) => setQuickTitle(e.target.value)}
                  placeholder={t("Add a task...")}
                  aria-label={t("Add a task...")}
                />
                <label className="gt-quick-date-btn" title={t("Due date")}>
                  <Calendar size={13} />
                  <input
                    type="date"
                    value={quickDueDate}
                    onChange={(e) => setQuickDueDate(e.target.value)}
                    aria-label={t("Due date")}
                  />
                  {quickDueDate && <span className="gt-quick-date-val">{quickDueDate.slice(5)}</span>}
                </label>
                <button
                  type="button"
                  className={`gt-quick-notes-toggle${quickNotesOpen ? " active" : ""}`}
                  onClick={() => setQuickNotesOpen((v) => !v)}
                  title={t("Notes")}
                >
                  {t("Notes")}
                </button>
                <Button
                  type="submit"
                  variant="secondary"
                  className="gt-mini-btn"
                  disabled={!quickTitle.trim()}
                >
                  {t("Add task")}
                </Button>
              </div>
              {quickNotesOpen && (
                <textarea
                  className="gt-quick-notes-input"
                  rows={2}
                  value={quickNotes}
                  onChange={(e) => setQuickNotes(e.target.value)}
                  placeholder={t("Add notes...")}
                />
              )}
            </form>
          )}

          <div className="gt-main-scroll">
            <div ref={taskListBodyRef} className="gt-task-list">
              {dropTarget && dropLineTop !== null && !hoverListId && (
                <div
                  className={`gt-drop-indicator${dropTarget.depth === 1 ? " is-indented" : ""}${dropTarget.reason === "parent_has_children" ? " is-restricted" : ""}`}
                  style={{ top: `${dropLineTop}px` }}
                >
                  <span className="gt-drop-dot" />
                  <span className="gt-drop-line" />
                  {dropTarget.depth === 1 && dropTarget.targetParentTitle && (
                    <span className="gt-drop-badge">
                      {t("Subtask of {title}").replace("{title}", dropTarget.targetParentTitle)}
                    </span>
                  )}
                  {dropTarget.reason === "parent_has_children" && (
                    <span className="gt-drop-badge is-warn">
                      {t("Tasks with subtasks stay at top level")}
                    </span>
                  )}
                </div>
              )}

              {!loading && tree.flatActiveRows.length === 0 && (
                <div className="gt-empty-state">
                  <ListTodo size={22} />
                  <p>{searchQuery ? t("No matching tasks") : t("No tasks in this list")}</p>
                </div>
              )}

              {tree.flatActiveRows.map((row, idx) => {
                const { task, depth } = row;
                const activeChildCount = tree.activeTasks.filter(
                  (t) => t.parentId === task.id,
                ).length;
                const isDraggingSelf =
                  activeDrag?.active &&
                  (activeDrag.taskId === task.id || row.parentId === activeDrag.taskId);
                const isDropParentTarget =
                  activeDrag?.active &&
                  dropTarget?.depth === 1 &&
                  dropTarget.parentId === task.id;
                const due = formatDueBadge(task.dueDate, todayKey);
                const canIndent =
                  depth === 0 &&
                  activeChildCount === 0 &&
                  idx > 0 &&
                  searchQuery.trim() === "";
                const isEditingInline = editingTaskId === task.id;

                return (
                  <div key={task.id} className="gt-row-wrapper">
                    <div
                      ref={(el) => {
                        if (el) rowRefs.current.set(task.id, el);
                        else rowRefs.current.delete(task.id);
                      }}
                      className={`gt-task-row${depth === 1 ? " is-subtask" : ""}${row.isLastChild ? " is-last-subtask" : ""}${selectedTaskId === task.id ? " is-selected" : ""}${isDraggingSelf ? " is-dragging" : ""}${isDropParentTarget ? " is-nest-target" : ""}`}
                      onPointerDown={(e) => startRowDrag(e, row, false)}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("button, input")) return;
                        setSelectedTaskId(task.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === "Tab" && !e.shiftKey && canIndent) {
                          e.preventDefault();
                          void handleIndentUnderPrevious(row);
                        } else if (e.key === "Tab" && e.shiftKey && depth === 1) {
                          e.preventDefault();
                          void handlePromoteToRoot(row);
                        }
                      }}
                      tabIndex={0}
                    >
                      <button
                        type="button"
                        className="gt-drag-grip"
                        aria-label={t("Drag to reorder or drag right to make subtask")}
                        onPointerDown={(e) => startRowDrag(e, row, true)}
                      >
                        <GripVertical size={13} />
                      </button>

                      {depth === 0 ? (
                        activeChildCount > 0 ? (
                          <button
                            type="button"
                            className="gt-collapse-btn"
                            data-no-drag="true"
                            aria-label={
                              row.isCollapsed ? t("Expand subtasks") : t("Collapse subtasks")
                            }
                            onClick={() => toggleCollapse(task.id)}
                          >
                            {row.isCollapsed ? (
                              <ChevronRight size={13} />
                            ) : (
                              <ChevronDown size={13} />
                            )}
                          </button>
                        ) : (
                          <span className="gt-collapse-spacer" />
                        )
                      ) : (
                        <span className="gt-subtask-connector" aria-hidden="true">
                          <CornerDownRight size={12} />
                        </span>
                      )}

                      <button
                        type="button"
                        className="gt-check-circle"
                        data-no-drag="true"
                        aria-label={t("Mark completed")}
                        onClick={() => void handleToggleTaskStatus(task)}
                      >
                        <Check size={11} className="gt-check-preview" />
                      </button>

                      <div className="gt-task-content">
                        {isEditingInline ? (
                          <input
                            type="text"
                            className="gt-inline-title-input"
                            autoFocus
                            value={editingTaskTitle}
                            onChange={(e) => setEditingTaskTitle(e.target.value)}
                            onBlur={() => void handleCommitTitleEdit(task.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                void handleCommitTitleEdit(task.id);
                              } else if (e.key === "Escape") {
                                setEditingTaskId(null);
                              }
                            }}
                          />
                        ) : (
                          <span
                            className="gt-task-title"
                            onDoubleClick={() => {
                              setEditingTaskId(task.id);
                              setEditingTaskTitle(task.title);
                            }}
                          >
                            {task.title}
                          </span>
                        )}
                        {task.notes && !isEditingInline && (
                          <span className="gt-task-notes-preview">{task.notes}</span>
                        )}
                      </div>

                      <div className="gt-task-meta">
                        {row.totalChildCount > 0 && (
                          <span className="gt-subtask-badge" title={t("Subtask")}>
                            {row.completedChildCount}/{row.totalChildCount}
                          </span>
                        )}
                        {due && (
                          <span className={`gt-due-badge is-${due.tone}`}>
                            {due.tone === "today" ? t("Today") : due.label}
                          </span>
                        )}
                      </div>

                      <div className="gt-row-actions" data-no-drag="true">
                        {depth === 0 && (
                          <button
                            type="button"
                            className="gt-row-action-btn"
                            title={t("Add subtask")}
                            onClick={() => {
                              setAddingSubtaskFor(task.id);
                              setSubtaskTitle("");
                            }}
                          >
                            <Plus size={13} />
                          </button>
                        )}
                        {canIndent && (
                          <button
                            type="button"
                            className="gt-row-action-btn"
                            title={t("Indent as subtask")}
                            onClick={() => void handleIndentUnderPrevious(row)}
                          >
                            <IndentIncrease size={13} />
                          </button>
                        )}
                        {depth === 1 && (
                          <button
                            type="button"
                            className="gt-row-action-btn"
                            title={t("Promote to top level")}
                            onClick={() => void handlePromoteToRoot(row)}
                          >
                            <IndentDecrease size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="gt-row-action-btn"
                          title={t("Rename")}
                          onClick={() => {
                            setEditingTaskId(task.id);
                            setEditingTaskTitle(task.title);
                          }}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="gt-row-action-btn is-danger"
                          title={t("Delete task")}
                          onClick={() => void handleDeleteTask(task.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {addingSubtaskFor === task.id && (
                      <form
                        className="gt-subtask-add-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleCreateSubtask(task.id);
                        }}
                      >
                        <CornerDownRight size={12} className="gt-subtask-connector" />
                        <input
                          type="text"
                          autoFocus
                          placeholder={t("Add a subtask...")}
                          value={subtaskTitle}
                          onChange={(e) => setSubtaskTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setAddingSubtaskFor(null);
                          }}
                        />
                        <Button
                          type="submit"
                          variant="secondary"
                          className="gt-mini-btn"
                          disabled={!subtaskTitle.trim()}
                        >
                          {t("Save")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          className="gt-mini-btn"
                          onClick={() => setAddingSubtaskFor(null)}
                        >
                          {t("Cancel")}
                        </Button>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>

            {tree.completedTasks.length > 0 && (
              <section className="gt-completed-section">
                <div className="gt-completed-header">
                  <button
                    type="button"
                    className="gt-completed-toggle"
                    onClick={() => setCompletedOpen((v) => !v)}
                  >
                    {completedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span>
                      {t("Completed")} ({tree.completedTasks.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    className="gt-clear-completed-btn"
                    onClick={() => void handleClearCompleted()}
                  >
                    {t("Clear completed")}
                  </button>
                </div>

                {completedOpen && (
                  <div className="gt-completed-list">
                    {tree.completedTasks.map((task) => (
                      <div
                        key={task.id}
                        className={`gt-task-row is-completed${selectedTaskId === task.id ? " is-selected" : ""}`}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest("button")) return;
                          setSelectedTaskId(task.id);
                        }}
                      >
                        <button
                          type="button"
                          className="gt-check-circle is-checked"
                          aria-label={t("Mark incomplete")}
                          onClick={() => void handleToggleTaskStatus(task)}
                        >
                          <Check size={11} />
                        </button>
                        <div className="gt-task-content">
                          <span className="gt-task-title">{task.title}</span>
                          {task.notes && (
                            <span className="gt-task-notes-preview">{task.notes}</span>
                          )}
                        </div>
                        <div className="gt-row-actions">
                          <button
                            type="button"
                            className="gt-row-action-btn is-danger"
                            title={t("Delete task")}
                            onClick={() => void handleDeleteTask(task.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </main>

        {selectedTask && (
          <aside className="gt-inspector">
            <div className="gt-inspector-head">
              <span>{t("Task details")}</span>
              <button
                type="button"
                className="gt-mini-icon-btn"
                onClick={() => setSelectedTaskId(null)}
                aria-label={t("Close")}
              >
                <X size={14} />
              </button>
            </div>
            <div className="gt-inspector-body">
              <div className="gt-field">
                <label htmlFor="gt-detail-title">{t("Title")}</label>
                <input
                  id="gt-detail-title"
                  type="text"
                  value={detailTitle}
                  onChange={(e) => setDetailTitle(e.target.value)}
                  onBlur={() => void handleSaveDetails()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSaveDetails();
                  }}
                />
              </div>

              <div className="gt-field">
                <label htmlFor="gt-detail-notes">{t("Notes")}</label>
                <textarea
                  id="gt-detail-notes"
                  rows={4}
                  value={detailNotes}
                  placeholder={t("Add notes...")}
                  onChange={(e) => setDetailNotes(e.target.value)}
                  onBlur={() => void handleSaveDetails()}
                />
              </div>

              <div className="gt-field">
                <label htmlFor="gt-detail-due">{t("Due date")}</label>
                <div className="gt-due-input-row">
                  <input
                    id="gt-detail-due"
                    type="date"
                    value={detailDue}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDetailDue(val);
                      void backend
                        .updateTask(selectedTask.id, { dueDate: val || null })
                        .then(refresh);
                    }}
                  />
                  {detailDue && (
                    <Button
                      variant="ghost"
                      className="gt-mini-btn"
                      onClick={() => {
                        setDetailDue("");
                        void backend
                          .updateTask(selectedTask.id, { dueDate: null })
                          .then(refresh);
                      }}
                    >
                      {t("Clear date")}
                    </Button>
                  )}
                </div>
              </div>

              {sameAccountLists.length > 1 && selectedTask.status !== "completed" && (
                <div className="gt-field">
                  <label htmlFor="gt-detail-list">{t("Move to list")}</label>
                  <select
                    id="gt-detail-list"
                    value={selectedTask.listId}
                    onChange={(e) => {
                      const dest = e.target.value;
                      if (dest !== selectedTask.listId) {
                        void handleMoveTask({
                          taskId: selectedTask.id,
                          destinationListId: dest,
                          parentId: null,
                          previousTaskId: null,
                        });
                      }
                    }}
                  >
                    {sameAccountLists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="gt-inspector-actions">
                <Button
                  variant="secondary"
                  className="gt-mini-btn"
                  onClick={() => void handleSaveDetails()}
                >
                  {t("Save")}
                </Button>
                <Button
                  variant="ghost"
                  className="gt-mini-btn gt-danger-text"
                  onClick={() => void handleDeleteTask(selectedTask.id)}
                >
                  <Trash2 size={12} />
                  <span>{t("Delete task")}</span>
                </Button>
              </div>
            </div>
          </aside>
        )}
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
          {hoverListId && (
            <span className="gt-drag-ghost-dest">
              {t("Move to {title}").replace(
                "{title}",
                bootstrap.lists.find((l) => l.id === hoverListId)?.title ?? "",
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
