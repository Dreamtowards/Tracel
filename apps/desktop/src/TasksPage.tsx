import { useMemo } from "react";
import { createDesktopTasksBackend } from "./tasks/tasksBackend";
import TasksView from "./tasks/TasksView";

export default function TasksPage() {
  const backend = useMemo(() => createDesktopTasksBackend(), []);
  return (
    <div className="local-tasks-page">
      <TasksView backend={backend} />
    </div>
  );
}
