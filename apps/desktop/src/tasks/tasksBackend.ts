import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { nativeClient } from "../native";
import {
  compareTasksOrder,
  DEFAULT_LOCAL_LIST_ID,
  LOCAL_ACCOUNT_ID,
  PROVIDER_LOCAL,
  type TaskDraft,
  type TaskItem,
  type TaskList,
  type TaskListDraft,
  type TaskListPatch,
  type TaskMoveRequest,
  type TaskPatch,
  type TasksBackend,
  type TasksBootstrapPayload,
} from "./model";

interface BrowserTasksState {
  lists: TaskList[];
  tasks: TaskItem[];
}

function createSeedState(): BrowserTasksState {
  const now = Date.now();
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const tomorrow = new Date(now + 86_400_000);
  const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;

  return {
    lists: [
      {
        id: DEFAULT_LOCAL_LIST_ID,
        accountId: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        externalId: DEFAULT_LOCAL_LIST_ID,
        title: "My Tasks",
        isDefault: true,
        position: "0000001000",
        syncStatus: "local",
        updatedAtMs: now,
      },
      {
        id: "local-work",
        accountId: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        externalId: "local-work",
        title: "Work & Projects",
        isDefault: false,
        position: "0000002000",
        syncStatus: "local",
        updatedAtMs: now,
      },
    ],
    tasks: [
      {
        id: "demo-task-1",
        listId: DEFAULT_LOCAL_LIST_ID,
        accountId: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        externalId: null,
        etag: null,
        title: "Review Tracel Google Tasks integration",
        notes: "Drag tasks to reorder or drag right to nest as subtasks.",
        status: "needsAction",
        parentId: null,
        externalParentId: null,
        position: "0000001000",
        dueDate: todayStr,
        dueTime: "15:00",
        completedAtMs: null,
        webViewLink: null,
        syncStatus: "local",
        updatedAtMs: now,
      },
      {
        id: "demo-task-1a",
        listId: DEFAULT_LOCAL_LIST_ID,
        accountId: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        externalId: null,
        etag: null,
        title: "Test dragging a subtask out to top level",
        notes: null,
        status: "needsAction",
        parentId: "demo-task-1",
        externalParentId: null,
        position: "0000001000",
        dueDate: null,
        dueTime: null,
        completedAtMs: null,
        webViewLink: null,
        syncStatus: "local",
        updatedAtMs: now,
      },
      {
        id: "demo-task-1b",
        listId: DEFAULT_LOCAL_LIST_ID,
        accountId: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        externalId: null,
        etag: null,
        title: "Drag tasks across lists in the left sidebar",
        notes: null,
        status: "needsAction",
        parentId: "demo-task-1",
        externalParentId: null,
        position: "0000002000",
        dueDate: null,
        dueTime: null,
        completedAtMs: null,
        webViewLink: null,
        syncStatus: "local",
        updatedAtMs: now,
      },
      {
        id: "demo-task-2",
        listId: DEFAULT_LOCAL_LIST_ID,
        accountId: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        externalId: null,
        etag: null,
        title: "Connect Google account in desktop client",
        notes: null,
        status: "needsAction",
        parentId: null,
        externalParentId: null,
        position: "0000002000",
        dueDate: tomorrowStr,
        dueTime: null,
        completedAtMs: null,
        webViewLink: null,
        syncStatus: "local",
        updatedAtMs: now,
      },
      {
        id: "demo-task-3",
        listId: DEFAULT_LOCAL_LIST_ID,
        accountId: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        externalId: null,
        etag: null,
        title: "Initial task list setup",
        notes: null,
        status: "completed",
        parentId: null,
        externalParentId: null,
        position: "0000003000",
        dueDate: null,
        dueTime: null,
        completedAtMs: now - 3_600_000,
        webViewLink: null,
        syncStatus: "local",
        updatedAtMs: now - 3_600_000,
      },
    ],
  };
}

function makePos(index: number): string {
  return String((index + 1) * 1000).padStart(10, "0");
}

function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}:${crypto.randomUUID()}`;
  }
  return `${prefix}:${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createBrowserTasksBackend(storageKey = "tracel.tasks.preview.v1"): TasksBackend {
  let memoryState: BrowserTasksState | null = null;
  const listeners = new Set<() => void>();

  const readState = (): BrowserTasksState => {
    try {
      if (typeof localStorage !== "undefined") {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as BrowserTasksState;
          if (Array.isArray(parsed.lists) && Array.isArray(parsed.tasks)) {
            return parsed;
          }
        }
      }
    } catch {
      // fall through to seed
    }
    if (!memoryState) {
      memoryState = createSeedState();
      writeState(memoryState);
    }
    return memoryState;
  };

  const writeState = (state: BrowserTasksState) => {
    memoryState = state;
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(storageKey, JSON.stringify(state));
      }
    } catch {
      // ignore storage failure in restricted environments
    }
    for (const listener of listeners) {
      listener();
    }
  };

  const reindexSiblings = (
    tasks: TaskItem[],
    listId: string,
    parentId: string | null,
    movedTaskId: string,
    previousTaskId: string | null,
  ) => {
    const siblings = tasks
      .filter(
        (t) =>
          t.listId === listId &&
          t.status !== "completed" &&
          (t.parentId ?? null) === parentId &&
          t.id !== movedTaskId,
      )
      .sort(compareTasksOrder);
    const moved = tasks.find((t) => t.id === movedTaskId);
    if (!moved) return;

    const insertIdx = previousTaskId
      ? (() => {
          const idx = siblings.findIndex((s) => s.id === previousTaskId);
          return idx === -1 ? siblings.length : idx + 1;
        })()
      : 0;
    siblings.splice(insertIdx, 0, moved);
    siblings.forEach((item, idx) => {
      item.position = makePos(idx);
    });
  };

  const buildBootstrap = (state: BrowserTasksState): TasksBootstrapPayload => ({
    accounts: [
      {
        id: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        email: null,
        displayName: "Local",
        status: "local",
        hasTasksScope: true,
        lastError: null,
        lastSyncedAtMs: null,
      },
    ],
    lists: state.lists,
    tasks: state.tasks,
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
  });

  return {
    supportsGoogleOAuth: false,

    async bootstrap() {
      return buildBootstrap(readState());
    },

    async createList(draft: TaskListDraft) {
      const title = draft.title.trim();
      if (!title) throw new Error("列表名称不能为空");
      const state = readState();
      const now = Date.now();
      const id = createId("list");
      const list: TaskList = {
        id,
        accountId: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        externalId: id,
        title,
        isDefault: false,
        position: makePos(state.lists.length),
        syncStatus: "local",
        updatedAtMs: now,
      };
      writeState({ ...state, lists: [...state.lists, list] });
      return list;
    },

    async updateList(id: string, patch: TaskListPatch) {
      const title = patch.title.trim();
      if (!title) throw new Error("列表名称不能为空");
      const state = readState();
      const now = Date.now();
      let updated: TaskList | null = null;
      const lists = state.lists.map((l) => {
        if (l.id !== id) return l;
        updated = { ...l, title, updatedAtMs: now };
        return updated;
      });
      if (!updated) throw new Error("任务列表不存在");
      writeState({ ...state, lists });
      return updated;
    },

    async deleteList(id: string) {
      const state = readState();
      const target = state.lists.find((l) => l.id === id);
      if (!target) throw new Error("任务列表不存在");
      if (target.isDefault || state.lists.length <= 1) {
        throw new Error("默认任务列表不能删除");
      }
      writeState({
        lists: state.lists.filter((l) => l.id !== id),
        tasks: state.tasks.filter((t) => t.listId !== id),
      });
    },

    async createTask(draft: TaskDraft) {
      const title = draft.title.trim();
      if (!title) throw new Error("任务标题不能为空");
      const state = readState();
      const parentId = draft.parentId ?? null;
      if (parentId) {
        const parent = state.tasks.find((t) => t.id === parentId);
        if (!parent) throw new Error("父任务不存在");
        if (parent.parentId) throw new Error("Google Tasks 仅支持一层子任务");
      }
      const now = Date.now();
      const task: TaskItem = {
        id: createId("task"),
        listId: draft.listId,
        accountId: LOCAL_ACCOUNT_ID,
        provider: PROVIDER_LOCAL,
        externalId: null,
        etag: null,
        title,
        notes: draft.notes?.trim() || null,
        status: "needsAction",
        parentId,
        externalParentId: null,
        position: "0000000000",
        dueDate: draft.dueDate || null,
        dueTime: draft.dueTime || null,
        completedAtMs: null,
        webViewLink: null,
        syncStatus: "local",
        updatedAtMs: now,
      };
      const nextTasks = [...state.tasks.map((t) => ({ ...t })), task];
      reindexSiblings(nextTasks, draft.listId, parentId, task.id, draft.previousTaskId ?? null);
      writeState({ ...state, tasks: nextTasks });
      return task;
    },

    async updateTask(id: string, patch: TaskPatch) {
      const state = readState();
      const now = Date.now();
      let updated: TaskItem | null = null;
      const tasks = state.tasks.map((t) => {
        if (t.id !== id) return t;
        const nextStatus = patch.status ?? t.status;
        const nextDueDate = patch.dueDate !== undefined ? patch.dueDate || null : t.dueDate;
        const nextDueTime =
          patch.dueTime !== undefined
            ? patch.dueTime || null
            : nextDueDate === null
              ? null
              : t.dueTime;
        updated = {
          ...t,
          title: patch.title !== undefined ? patch.title.trim() : t.title,
          notes: patch.notes !== undefined ? patch.notes?.trim() || null : t.notes,
          status: nextStatus,
          dueDate: nextDueDate,
          dueTime: nextDueTime,
          completedAtMs:
            nextStatus === "completed" ? (t.completedAtMs ?? now) : null,
          updatedAtMs: now,
        };
        return updated;
      });
      if (!updated) throw new Error("任务不存在");
      writeState({ ...state, tasks });
      return updated;
    },

    async moveTask(request: TaskMoveRequest) {
      const state = readState();
      const tasks = state.tasks.map((t) => ({ ...t }));
      const task = tasks.find((t) => t.id === request.taskId);
      if (!task) throw new Error("任务不存在");
      const targetListId = request.destinationListId ?? task.listId;
      const hasChildren = tasks.some(
        (t) => t.parentId === task.id && t.status !== "completed",
      );
      if (request.parentId) {
        if (hasChildren) {
          throw new Error("含子任务的父任务只能位于顶层（Google Tasks 仅支持一层子任务）");
        }
        const parent = tasks.find((t) => t.id === request.parentId);
        if (!parent || parent.parentId) {
          throw new Error("Google Tasks 仅支持一层子任务");
        }
      }
      const oldListId = task.listId;
      task.listId = targetListId;
      task.parentId = request.parentId;
      task.updatedAtMs = Date.now();

      if (targetListId !== oldListId) {
        for (const child of tasks) {
          if (child.parentId === task.id) {
            child.listId = targetListId;
            child.updatedAtMs = task.updatedAtMs;
          }
        }
      }

      reindexSiblings(
        tasks,
        targetListId,
        request.parentId,
        task.id,
        request.previousTaskId,
      );
      writeState({ ...state, tasks });
      return task;
    },

    async deleteTask(id: string) {
      const state = readState();
      writeState({
        ...state,
        tasks: state.tasks.filter((t) => t.id !== id && t.parentId !== id),
      });
    },

    async clearCompleted(listId: string) {
      const state = readState();
      writeState({
        ...state,
        tasks: state.tasks.filter(
          (t) => !(t.listId === listId && t.status === "completed"),
        ),
      });
    },

    async syncNow() {},

    async saveGoogleOAuthConfig() {
      return buildBootstrap(readState());
    },

    async clearGoogleOAuthConfig() {
      return buildBootstrap(readState());
    },

    async connectGoogle() {
      return buildBootstrap(readState());
    },

    async cancelGoogleConnect() {},

    async disconnectGoogle() {
      return buildBootstrap(readState());
    },

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function createDesktopTasksBackend(): TasksBackend {
  if (!nativeClient) {
    return createBrowserTasksBackend();
  }

  return {
    supportsGoogleOAuth: true,

    bootstrap() {
      return invoke<TasksBootstrapPayload>("tasks_bootstrap");
    },

    createList(draft: TaskListDraft) {
      return invoke<TaskList>("tasks_create_list", { draft });
    },

    updateList(id: string, patch: TaskListPatch) {
      return invoke<TaskList>("tasks_update_list", { id, patch });
    },

    deleteList(id: string) {
      return invoke<void>("tasks_delete_list", { id });
    },

    createTask(draft: TaskDraft) {
      return invoke<TaskItem>("tasks_create_task", { draft });
    },

    updateTask(id: string, patch: TaskPatch) {
      return invoke<TaskItem>("tasks_update_task", { id, patch });
    },

    moveTask(request: TaskMoveRequest) {
      return invoke<TaskItem>("tasks_move_task", { request });
    },

    deleteTask(id: string) {
      return invoke<void>("tasks_delete_task", { id });
    },

    clearCompleted(listId: string) {
      return invoke<void>("tasks_clear_completed", { listId });
    },

    syncNow(accountId?: string) {
      return invoke<void>("tasks_sync_now", { accountId: accountId ?? null });
    },

    saveGoogleOAuthConfig(clientId: string, clientSecret: string) {
      return invoke<TasksBootstrapPayload>("tasks_google_oauth_config_save", {
        clientId,
        clientSecret,
      });
    },

    clearGoogleOAuthConfig() {
      return invoke<TasksBootstrapPayload>("tasks_google_oauth_config_clear");
    },

    connectGoogle() {
      return invoke<TasksBootstrapPayload>("tasks_google_connect");
    },

    cancelGoogleConnect() {
      return invoke<void>("tasks_google_cancel_connect");
    },

    disconnectGoogle(accountId: string) {
      return invoke<TasksBootstrapPayload>("tasks_google_disconnect", { accountId });
    },

    subscribe(listener: () => void) {
      let active = true;
      const promise = listen("tasks:updated", () => {
        if (active) listener();
      });
      return () => {
        active = false;
        void promise.then((unlisten) => unlisten());
      };
    },
  };
}
