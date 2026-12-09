import assert from "node:assert/strict";
import test from "node:test";
import { desktopZh } from "../src/messages.zh";
import {
  buildTaskTree,
  DEFAULT_LOCAL_LIST_ID,
  formatDueBadge,
  isSameMovePosition,
  resolveDropTarget,
  type TaskItem,
} from "../src/tasks/model";
import { createBrowserTasksBackend } from "../src/tasks/tasksBackend";

function makeTask(partial: Partial<TaskItem> & { id: string; title: string }): TaskItem {
  return {
    listId: DEFAULT_LOCAL_LIST_ID,
    accountId: "local",
    provider: "local",
    externalId: null,
    etag: null,
    notes: null,
    status: "needsAction",
    parentId: null,
    externalParentId: null,
    position: "0000001000",
    dueDate: null,
    dueTime: null,
    completedAtMs: null,
    webViewLink: null,
    syncStatus: "local",
    updatedAtMs: 1000,
    ...partial,
  };
}

test("buildTaskTree arranges root tasks, subtasks, collapse state, and completed counts", () => {
  const tasks: TaskItem[] = [
    makeTask({ id: "r1", title: "Root 1", position: "0000001000" }),
    makeTask({ id: "c1", title: "Child 1", parentId: "r1", position: "0000001000" }),
    makeTask({ id: "c2", title: "Child 2", parentId: "r1", position: "0000002000", status: "completed" }),
    makeTask({ id: "r2", title: "Root 2", position: "0000002000" }),
  ];

  const expanded = buildTaskTree(tasks, DEFAULT_LOCAL_LIST_ID, new Set());
  assert.deepEqual(
    expanded.flatActiveRows.map((r) => [r.task.id, r.depth]),
    [
      ["r1", 0],
      ["c1", 1],
      ["r2", 0],
    ],
  );
  assert.equal(expanded.flatActiveRows[0].totalChildCount, 2);
  assert.equal(expanded.flatActiveRows[0].completedChildCount, 1);
  assert.equal(expanded.completedTasks.length, 1);

  const collapsed = buildTaskTree(tasks, DEFAULT_LOCAL_LIST_ID, new Set(["r1"]));
  assert.deepEqual(
    collapsed.flatActiveRows.map((r) => r.task.id),
    ["r1", "r2"],
  );
  assert.equal(collapsed.flatActiveRows[0].isCollapsed, true);
});

test("resolveDropTarget supports nesting, reordering, outdenting, and 1-level parent guard", () => {
  const tasks: TaskItem[] = [
    makeTask({ id: "r1", title: "Root 1", position: "0000001000" }),
    makeTask({ id: "c1", title: "Child 1", parentId: "r1", position: "0000001000" }),
    makeTask({ id: "c2", title: "Child 2", parentId: "r1", position: "0000002000" }),
    makeTask({ id: "r2", title: "Root 2", position: "0000002000" }),
    makeTask({ id: "r3", title: "Root 3", position: "0000003000" }),
  ];
  const tree = buildTaskTree(tasks, DEFAULT_LOCAL_LIST_ID, new Set());
  // Rows: 0:r1, 1:c1, 2:c2, 3:r2, 4:r3

  // 1. Drag r2 into r1's subtasks between c1 and c2 (gap 2)
  const intoChildren = resolveDropTarget({
    rows: tree.flatActiveRows,
    activeTasks: tree.activeTasks,
    draggedTaskId: "r2",
    rawGapIndex: 2,
    indented: false,
  });
  assert.equal(intoChildren.depth, 1);
  assert.equal(intoChildren.parentId, "r1");
  assert.equal(intoChildren.previousTaskId, "c1");

  // 2. Drag r3 below r2 and indent right (gap 4, indented: true) -> child of r2
  const nestUnderR2 = resolveDropTarget({
    rows: tree.flatActiveRows,
    activeTasks: tree.activeTasks,
    draggedTaskId: "r3",
    rawGapIndex: 4,
    indented: true,
  });
  assert.equal(nestUnderR2.depth, 1);
  assert.equal(nestUnderR2.parentId, "r2");
  assert.equal(nestUnderR2.previousTaskId, null);

  // 3. Outdent c2 to root level after r1 (gap 3, indented: false)
  const outdentC2 = resolveDropTarget({
    rows: tree.flatActiveRows,
    activeTasks: tree.activeTasks,
    draggedTaskId: "c2",
    rawGapIndex: 3,
    indented: false,
  });
  assert.equal(outdentC2.depth, 0);
  assert.equal(outdentC2.parentId, null);
  assert.equal(outdentC2.previousTaskId, "r1");

  // 4. Drag r1 (which has children c1, c2) with indented: true -> stays at root with guard reason
  const dragParent = resolveDropTarget({
    rows: tree.flatActiveRows,
    activeTasks: tree.activeTasks,
    draggedTaskId: "r1",
    rawGapIndex: 4,
    indented: true,
  });
  assert.equal(dragParent.depth, 0);
  assert.equal(dragParent.parentId, null);
  assert.equal(dragParent.previousTaskId, "r2");
  assert.equal(dragParent.reason, "parent_has_children");

  // 5. Same position check
  assert.equal(
    isSameMovePosition(tree.activeTasks, "c2", { parentId: "r1", previousTaskId: "c1" }),
    true,
  );
  assert.equal(
    isSameMovePosition(tree.activeTasks, "c2", { parentId: null, previousTaskId: "r1" }),
    false,
  );
});

test("browser tasks backend handles lists, parent-child moves, cross-list moves, and clearCompleted", async () => {
  const backend = createBrowserTasksBackend(`test-tasks-${Date.now()}`);
  const boot = await backend.bootstrap();
  assert.ok(boot.lists.length >= 2);

  const parent = await backend.createTask({
    listId: DEFAULT_LOCAL_LIST_ID,
    title: "Parent",
  });
  const child = await backend.createTask({
    listId: DEFAULT_LOCAL_LIST_ID,
    title: "Leaf",
    previousTaskId: parent.id,
  });

  // Nest child under parent
  const nested = await backend.moveTask({
    taskId: child.id,
    parentId: parent.id,
    previousTaskId: null,
  });
  assert.equal(nested.parentId, parent.id);

  // Reject nesting a parent that has subtasks
  const third = await backend.createTask({
    listId: DEFAULT_LOCAL_LIST_ID,
    title: "Third",
  });
  await assert.rejects(() =>
    backend.moveTask({
      taskId: parent.id,
      parentId: third.id,
      previousTaskId: null,
    }),
  );

  // Move parent across lists carries its subtask
  const secondList = boot.lists[1];
  await backend.moveTask({
    taskId: parent.id,
    destinationListId: secondList.id,
    parentId: null,
    previousTaskId: null,
  });
  const afterMove = await backend.bootstrap();
  const movedChild = afterMove.tasks.find((t) => t.id === child.id)!;
  assert.equal(movedChild.listId, secondList.id);
  assert.equal(movedChild.parentId, parent.id);

  // Complete & clear
  await backend.updateTask(third.id, { status: "completed" });
  await backend.clearCompleted(DEFAULT_LOCAL_LIST_ID);
  const afterClear = await backend.bootstrap();
  assert.equal(
    afterClear.tasks.some((t) => t.id === third.id),
    false,
  );
});

test("desktop Chinese catalog includes Tasks translations", () => {
  assert.equal(desktopZh["Tasks"], "任务");
  assert.equal(desktopZh["Add subtask"], "添加子任务");
  assert.equal(desktopZh["Clear completed"], "清理已完成");
  assert.equal(desktopZh["Details"], "简介");
});

test("formatDueBadge formats date and time with today and overdue tones", () => {
  assert.deepEqual(formatDueBadge("2026-12-09", "14:30", "2026-12-09", "zh-CN"), {
    label: "今天 · 14:30",
    tone: "today",
  });
  assert.equal(formatDueBadge("2026-12-08", null, "2026-12-09", "en")?.tone, "overdue");
  assert.equal(formatDueBadge("2026-12-11", "09:00", "2026-12-09", "en")?.tone, "upcoming");
});
