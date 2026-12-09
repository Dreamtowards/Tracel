export const PROVIDER_LOCAL = "local";
export const PROVIDER_GOOGLE = "google";
export const LOCAL_ACCOUNT_ID = "local";
export const DEFAULT_LOCAL_LIST_ID = "local-tasks";

export type TaskStatus = "needsAction" | "completed";

export interface TaskAccount {
  id: string;
  provider: string;
  email: string | null;
  displayName: string;
  status: string;
  hasTasksScope: boolean;
  lastError: string | null;
  lastSyncedAtMs: number | null;
}

export interface TaskList {
  id: string;
  accountId: string;
  provider: string;
  externalId: string;
  title: string;
  isDefault: boolean;
  position: string;
  syncStatus: string;
  updatedAtMs: number;
}

export interface TaskItem {
  id: string;
  listId: string;
  accountId: string;
  provider: string;
  externalId: string | null;
  etag: string | null;
  title: string;
  notes: string | null;
  status: TaskStatus;
  parentId: string | null;
  externalParentId: string | null;
  position: string;
  dueDate: string | null;
  dueTime: string | null;
  completedAtMs: number | null;
  webViewLink: string | null;
  syncStatus: string;
  updatedAtMs: number;
}

export interface TasksSyncStatus {
  pendingOutboxCount: number;
  syncing: boolean;
  lastError: string | null;
  lastSyncedAtMs: number | null;
}

export interface TasksBootstrapPayload {
  accounts: TaskAccount[];
  lists: TaskList[];
  tasks: TaskItem[];
  sync: TasksSyncStatus;
  oauthConfigured: boolean;
  oauthClientIdHint: string | null;
  oauthSource: string | null;
  oauthHasCustomConfig: boolean;
}

export interface TaskListDraft {
  accountId?: string | null;
  title: string;
}

export interface TaskListPatch {
  title: string;
}

export interface TaskDraft {
  listId: string;
  title: string;
  notes?: string | null;
  dueDate?: string | null;
  dueTime?: string | null;
  parentId?: string | null;
  previousTaskId?: string | null;
}

export interface TaskPatch {
  title?: string;
  notes?: string | null;
  status?: TaskStatus;
  dueDate?: string | null;
  dueTime?: string | null;
}

export interface TaskMoveRequest {
  taskId: string;
  destinationListId?: string | null;
  parentId: string | null;
  previousTaskId: string | null;
}

export interface TasksBackend {
  supportsGoogleOAuth: boolean;
  bootstrap(): Promise<TasksBootstrapPayload>;
  createList(draft: TaskListDraft): Promise<TaskList>;
  updateList(id: string, patch: TaskListPatch): Promise<TaskList>;
  deleteList(id: string): Promise<void>;
  createTask(draft: TaskDraft): Promise<TaskItem>;
  updateTask(id: string, patch: TaskPatch): Promise<TaskItem>;
  moveTask(request: TaskMoveRequest): Promise<TaskItem>;
  deleteTask(id: string): Promise<void>;
  clearCompleted(listId: string): Promise<void>;
  syncNow(accountId?: string): Promise<void>;
  saveGoogleOAuthConfig(clientId: string, clientSecret: string): Promise<TasksBootstrapPayload>;
  clearGoogleOAuthConfig(): Promise<TasksBootstrapPayload>;
  connectGoogle(): Promise<TasksBootstrapPayload>;
  cancelGoogleConnect(): Promise<void>;
  disconnectGoogle(accountId: string): Promise<TasksBootstrapPayload>;
  subscribe(listener: () => void): () => void;
}

export interface FlatTaskRow {
  task: TaskItem;
  depth: 0 | 1;
  parentId: string | null;
  totalChildCount: number;
  completedChildCount: number;
  isCollapsed: boolean;
  isLastChild: boolean;
}

export interface TaskTreeResult {
  flatActiveRows: FlatTaskRow[];
  activeTasks: TaskItem[];
  completedTasks: TaskItem[];
  activeCount: number;
  completedCount: number;
}

export interface TaskDropTarget {
  valid: boolean;
  reason?: "parent_has_children";
  gapIndex: number;
  depth: 0 | 1;
  parentId: string | null;
  previousTaskId: string | null;
  targetParentTitle?: string;
}

export function compareTasksOrder(a: TaskItem, b: TaskItem): number {
  if (a.position !== b.position) {
    return a.position < b.position ? -1 : 1;
  }
  if (a.updatedAtMs !== b.updatedAtMs) {
    return a.updatedAtMs - b.updatedAtMs;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function buildTaskTree(
  tasks: readonly TaskItem[],
  listId: string,
  collapsedIds: ReadonlySet<string>,
  searchQuery = "",
): TaskTreeResult {
  const listTasks = tasks.filter((t) => t.listId === listId);
  const query = searchQuery.trim().toLowerCase();

  const activeTasks = listTasks.filter((t) => t.status !== "completed");
  const completedTasks = listTasks
    .filter((t) => t.status === "completed")
    .sort((a, b) => (b.completedAtMs ?? b.updatedAtMs) - (a.completedAtMs ?? a.updatedAtMs));

  const activeById = new Map<string, TaskItem>();
  for (const t of activeTasks) {
    activeById.set(t.id, t);
  }

  const allChildrenByParent = new Map<string, TaskItem[]>();
  const activeChildrenByParent = new Map<string, TaskItem[]>();
  const roots: TaskItem[] = [];

  for (const t of listTasks) {
    if (t.parentId) {
      const arr = allChildrenByParent.get(t.parentId) ?? [];
      arr.push(t);
      allChildrenByParent.set(t.parentId, arr);
    }
  }

  for (const t of activeTasks) {
    if (t.parentId && activeById.has(t.parentId)) {
      const arr = activeChildrenByParent.get(t.parentId) ?? [];
      arr.push(t);
      activeChildrenByParent.set(t.parentId, arr);
    } else {
      roots.push(t);
    }
  }

  roots.sort(compareTasksOrder);
  for (const children of activeChildrenByParent.values()) {
    children.sort(compareTasksOrder);
  }

  const matchesQuery = (t: TaskItem): boolean => {
    if (!query) return true;
    return (
      t.title.toLowerCase().includes(query) ||
      (t.notes?.toLowerCase().includes(query) ?? false)
    );
  };

  const flatActiveRows: FlatTaskRow[] = [];
  for (const root of roots) {
    const children = activeChildrenByParent.get(root.id) ?? [];
    const allChildren = allChildrenByParent.get(root.id) ?? [];
    const completedChildCount = allChildren.filter((c) => c.status === "completed").length;

    const matchingChildren = query ? children.filter(matchesQuery) : children;
    const rootMatches = matchesQuery(root);
    if (query && !rootMatches && matchingChildren.length === 0) {
      continue;
    }

    const isCollapsed = !query && collapsedIds.has(root.id) && children.length > 0;
    flatActiveRows.push({
      task: root,
      depth: 0,
      parentId: null,
      totalChildCount: allChildren.length,
      completedChildCount,
      isCollapsed,
      isLastChild: false,
    });

    if (!isCollapsed) {
      const visibleChildren = query && !rootMatches ? matchingChildren : children;
      visibleChildren.forEach((child, idx) => {
        flatActiveRows.push({
          task: child,
          depth: 1,
          parentId: root.id,
          totalChildCount: 0,
          completedChildCount: 0,
          isCollapsed: false,
          isLastChild: idx === visibleChildren.length - 1,
        });
      });
    }
  }

  const visibleCompleted = query ? completedTasks.filter(matchesQuery) : completedTasks;

  return {
    flatActiveRows,
    activeTasks,
    completedTasks: visibleCompleted,
    activeCount: activeTasks.length,
    completedCount: completedTasks.length,
  };
}

function getLastActiveChildId(
  activeTasks: readonly TaskItem[],
  parentId: string,
  excludeTaskId: string,
): string | null {
  const children = activeTasks
    .filter((t) => t.parentId === parentId && t.id !== excludeTaskId)
    .sort(compareTasksOrder);
  return children.length > 0 ? children[children.length - 1].id : null;
}

export function resolveDropTarget(params: {
  rows: readonly FlatTaskRow[];
  activeTasks: readonly TaskItem[];
  draggedTaskId: string;
  rawGapIndex: number;
  indented: boolean;
}): TaskDropTarget {
  const { rows, activeTasks, draggedTaskId, rawGapIndex, indented } = params;
  const clampedGap = Math.max(0, Math.min(rows.length, rawGapIndex));
  const draggedHasChildren = activeTasks.some((t) => t.parentId === draggedTaskId);

  const isDraggedOrChild = (row: FlatTaskRow): boolean =>
    row.task.id === draggedTaskId || row.parentId === draggedTaskId;

  // Prevent dropping strictly inside the dragged parent's own subtree.
  let gapIndex = clampedGap;
  const draggedIdx = rows.findIndex((r) => r.task.id === draggedTaskId);
  if (draggedIdx !== -1) {
    let subtreeEnd = draggedIdx + 1;
    while (subtreeEnd < rows.length && rows[subtreeEnd].parentId === draggedTaskId) {
      subtreeEnd += 1;
    }
    if (gapIndex > draggedIdx && gapIndex < subtreeEnd) {
      gapIndex = gapIndex - draggedIdx <= subtreeEnd - gapIndex ? draggedIdx : subtreeEnd;
    }
  }

  // Find nearest neighbors outside the dragged task/subtree.
  let prevNeighbor: FlatTaskRow | null = null;
  for (let i = gapIndex - 1; i >= 0; i -= 1) {
    if (!isDraggedOrChild(rows[i])) {
      prevNeighbor = rows[i];
      break;
    }
  }
  let nextNeighbor: FlatTaskRow | null = null;
  for (let i = gapIndex; i < rows.length; i += 1) {
    if (!isDraggedOrChild(rows[i])) {
      nextNeighbor = rows[i];
      break;
    }
  }

  // Parents that have subtasks can only be reordered at root level (Google Tasks 1-level limit).
  if (draggedHasChildren) {
    if (nextNeighbor && nextNeighbor.depth === 1) {
      // Snap out of the enclosing parent's child block to the closest root boundary.
      const parentId = nextNeighbor.parentId;
      const parentIdx = rows.findIndex((r) => r.task.id === parentId);
      let blockEnd = gapIndex;
      while (blockEnd < rows.length && rows[blockEnd].parentId === parentId) {
        blockEnd += 1;
      }
      const snappedGap =
        parentIdx !== -1 && gapIndex - parentIdx < blockEnd - gapIndex ? parentIdx : blockEnd;
      let snappedPrev: FlatTaskRow | null = null;
      for (let i = snappedGap - 1; i >= 0; i -= 1) {
        if (!isDraggedOrChild(rows[i])) {
          snappedPrev = rows[i];
          break;
        }
      }
      return {
        valid: true,
        reason: indented ? "parent_has_children" : undefined,
        gapIndex: snappedGap,
        depth: 0,
        parentId: null,
        previousTaskId: snappedPrev ? (snappedPrev.parentId ?? snappedPrev.task.id) : null,
      };
    }

    return {
      valid: true,
      reason: indented && prevNeighbor !== null ? "parent_has_children" : undefined,
      gapIndex,
      depth: 0,
      parentId: null,
      previousTaskId: prevNeighbor ? (prevNeighbor.parentId ?? prevNeighbor.task.id) : null,
    };
  }

  // Case 1: Dropping inside an existing parent's visible subtask block.
  if (nextNeighbor && nextNeighbor.depth === 1 && nextNeighbor.parentId) {
    const parentRow = rows.find((r) => r.task.id === nextNeighbor!.parentId);
    const previousTaskId =
      prevNeighbor && prevNeighbor.depth === 1 && prevNeighbor.parentId === nextNeighbor.parentId
        ? prevNeighbor.task.id
        : null;
    return {
      valid: true,
      gapIndex,
      depth: 1,
      parentId: nextNeighbor.parentId,
      previousTaskId,
      targetParentTitle: parentRow?.task.title,
    };
  }

  // Case 2: Dropping at the very top of the list.
  if (!prevNeighbor) {
    return {
      valid: true,
      gapIndex,
      depth: 0,
      parentId: null,
      previousTaskId: null,
    };
  }

  // Case 3: Dropping after a childless root or after the last child of a parent.
  const candidateParentId = prevNeighbor.parentId ?? prevNeighbor.task.id;
  const candidateParentRow = rows.find((r) => r.task.id === candidateParentId);

  if (indented) {
    const previousTaskId =
      prevNeighbor.depth === 1
        ? prevNeighbor.task.id
        : getLastActiveChildId(activeTasks, candidateParentId, draggedTaskId);
    return {
      valid: true,
      gapIndex,
      depth: 1,
      parentId: candidateParentId,
      previousTaskId,
      targetParentTitle: candidateParentRow?.task.title,
    };
  }

  return {
    valid: true,
    gapIndex,
    depth: 0,
    parentId: null,
    previousTaskId: candidateParentId,
  };
}

export function isSameMovePosition(
  tasks: readonly TaskItem[],
  taskId: string,
  target: Pick<TaskDropTarget, "parentId" | "previousTaskId">,
  destinationListId?: string | null,
): boolean {
  const current = tasks.find((t) => t.id === taskId);
  if (!current) return true;
  if (destinationListId && current.listId !== destinationListId) return false;
  if ((current.parentId ?? null) !== target.parentId) return false;

  const siblings = tasks
    .filter(
      (t) =>
        t.listId === current.listId &&
        t.status !== "completed" &&
        (t.parentId ?? null) === target.parentId,
    )
    .sort(compareTasksOrder);
  const idx = siblings.findIndex((t) => t.id === taskId);
  if (idx === -1) return false;
  const currentPrev = idx > 0 ? siblings[idx - 1].id : null;
  return currentPrev === target.previousTaskId;
}

export function formatDueBadge(
  dueDate: string | null,
  dueTime: string | null,
  todayKey: string,
  locale = "en",
): { label: string; tone: "overdue" | "today" | "upcoming" } | null {
  if (!dueDate && !dueTime) return null;
  let datePart = "";
  let tone: "overdue" | "today" | "upcoming" = "upcoming";
  if (dueDate) {
    if (dueDate < todayKey) {
      tone = "overdue";
    } else if (dueDate === todayKey) {
      tone = "today";
    }
    if (dueDate === todayKey) {
      datePart = locale.startsWith("zh") ? "今天" : "Today";
    } else {
      const [y, m, d] = dueDate.split("-").map(Number);
      if (y && m && d) {
        const dt = new Date(y, m - 1, d);
        datePart = dt.toLocaleDateString(locale.startsWith("zh") ? "zh-CN" : "en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
        });
      } else {
        datePart = dueDate;
      }
    }
  }
  const label = [datePart, dueTime].filter(Boolean).join(" · ");
  return { label, tone };
}

export function localTodayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
