import CalendarView from "@tracel/calendar";
import type { CalendarTaskOverlay } from "@tracel/calendar/model";
import "@tracel/calendar/styles.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createDesktopCalendarBackend } from "./calendarBackend";
import { createDesktopTasksBackend } from "./tasks/tasksBackend";

export default function CalendarPage({ onOpenTasks }: { onOpenTasks?: () => void }) {
  const rawCalendarBackend = useMemo(() => createDesktopCalendarBackend(), []);
  const tasksBackend = useMemo(() => createDesktopTasksBackend(), []);
  const calendarBackend = useMemo(
    () => ({
      ...rawCalendarBackend,
      async syncNow(accountId?: string) {
        await Promise.all([
          rawCalendarBackend.syncNow(accountId),
          tasksBackend.syncNow(accountId).catch(() => {}),
        ]);
      },
    }),
    [rawCalendarBackend, tasksBackend],
  );
  const [tasks, setTasks] = useState<CalendarTaskOverlay[]>([]);

  const loadTasks = useCallback(async () => {
    try {
      const boot = await tasksBackend.bootstrap();
      const listTitles = new Map(boot.lists.map((l) => [l.id, l.title]));
      const overlays: CalendarTaskOverlay[] = [];
      for (const t of boot.tasks) {
        if (!t.dueDate) continue;
        overlays.push({
          id: t.id,
          listId: t.listId,
          listTitle: listTitles.get(t.listId) ?? "Tasks",
          title: t.title,
          notes: t.notes,
          status: t.status,
          dueDate: t.dueDate,
          dueTime: t.dueTime,
          updatedAtMs: t.updatedAtMs,
        });
      }
      setTasks(overlays);
    } catch {
      // Keep calendar usable if tasks store fails.
    }
  }, [tasksBackend]);

  useEffect(() => {
    void loadTasks();
    void tasksBackend.syncNow().catch(() => {});
    return tasksBackend.subscribe(() => {
      void loadTasks();
    });
  }, [tasksBackend, loadTasks]);

  return (
    <div className="local-calendar-page">
      <CalendarView
        backend={calendarBackend}
        tasks={tasks}
        onToggleTaskStatus={async (taskId, completed) => {
          await tasksBackend.updateTask(taskId, {
            status: completed ? "completed" : "needsAction",
          });
          await loadTasks();
        }}
        onUpdateTask={async (taskId, patch) => {
          await tasksBackend.updateTask(taskId, patch);
          await loadTasks();
        }}
        onDeleteTask={async (taskId) => {
          await tasksBackend.deleteTask(taskId);
          await loadTasks();
        }}
        onOpenTasks={onOpenTasks}
      />
    </div>
  );
}
