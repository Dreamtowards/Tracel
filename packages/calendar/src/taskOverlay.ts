import type { CalendarSource, CalendarTaskOverlay, ExpandedEventInstance } from "./model";
import {
  addDaysToDateKey,
  getZonedParts,
  localDayEndMs,
  localDayStartMs,
  parseDateKey,
  utcMsToDateKey,
  zonedPartsToUtcMs,
} from "./time";

export const TASKS_CALENDAR_ID = "__tasks__";
export const DEFAULT_TASKS_COLOR = "#668be1";
const DEFAULT_TASK_DURATION_MINUTES = 30;

export function createTasksCalendarSource(
  name: string,
  timeZone: string,
  visible: boolean,
  readOnly: boolean,
): CalendarSource {
  return {
    id: TASKS_CALENDAR_ID,
    accountId: "tasks",
    provider: "tasks",
    externalId: TASKS_CALENDAR_ID,
    name,
    color: DEFAULT_TASKS_COLOR,
    timezone: timeZone,
    isPrimary: false,
    readOnly,
    visible,
    sortOrder: 999,
  };
}

function normalizeTaskTitle(title: string): string {
  return title.trim().toLocaleLowerCase();
}

function pickBestMatchingTask(
  candidates: readonly CalendarTaskOverlay[],
  consumedTaskIds: ReadonlySet<string>,
  startClock: string,
): CalendarTaskOverlay | undefined {
  const available = candidates.filter((t) => !consumedTaskIds.has(t.id));
  if (available.length === 0) return undefined;
  return (
    available.find((t) => t.dueTime === startClock) ??
    available.find((t) => !t.dueTime) ??
    available[0]
  );
}

export function mergeTasksAndEventInstances(
  eventInstances: readonly ExpandedEventInstance[],
  tasks: readonly CalendarTaskOverlay[],
  tasksCalendar: CalendarSource,
  viewerTz: string,
  renderDateKeys: readonly string[],
  taskDurations?: ReadonlyMap<string, number>,
): ExpandedEventInstance[] {
  if (tasks.length === 0) {
    return [...eventInstances];
  }

  // Google Tasks API strips time-of-day from `due`, while time-blocked Google
  // Tasks sync simultaneously as timed Google Calendar events. Even if a local
  // `dueTime` was cached on the task row, merge matching timed calendar events
  // 1-to-1 with Tasks on the same local date and title so there is never both an
  // ordinary event block and a duplicate task entry.
  const tasksByDateAndTitle = new Map<string, CalendarTaskOverlay[]>();
  for (const task of tasks) {
    if (!task.dueDate) continue;
    const key = `${task.dueDate}\0${normalizeTaskTitle(task.title)}`;
    const list = tasksByDateAndTitle.get(key);
    if (list) list.push(task);
    else tasksByDateAndTitle.set(key, [task]);
  }

  const consumedTaskIds = new Set<string>();
  const mergedEvents: ExpandedEventInstance[] = [];

  for (const inst of eventInstances) {
    if (!inst.isAllDay && !inst.calendar.readOnly && !inst.event.id.startsWith("task:")) {
      const normalizedTitle = normalizeTaskTitle(inst.event.title);
      const startDate = utcMsToDateKey(inst.startMs, viewerTz);
      const endDate = utcMsToDateKey(Math.max(inst.startMs, inst.endMs - 1), viewerTz);
      const parts = getZonedParts(inst.startMs, viewerTz);
      const startClock = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;

      const startCandidates = tasksByDateAndTitle.get(`${startDate}\0${normalizedTitle}`);
      let matched = startCandidates
        ? pickBestMatchingTask(startCandidates, consumedTaskIds, startClock)
        : undefined;
      if (!matched && endDate !== startDate) {
        const endCandidates = tasksByDateAndTitle.get(`${endDate}\0${normalizedTitle}`);
        if (endCandidates) {
          matched = pickBestMatchingTask(endCandidates, consumedTaskIds, startClock);
        }
      }

      if (matched) {
        consumedTaskIds.add(matched.id);
        if (!tasksCalendar.visible) {
          continue;
        }
        mergedEvents.push({
          ...inst,
          calendar: tasksCalendar,
          event: {
            ...inst.event,
            colorOverride: null,
          },
          taskMeta: {
            taskId: matched.id,
            listId: matched.listId,
            listTitle: matched.listTitle,
            completed: matched.status === "completed",
            dueDate: matched.dueDate,
            dueTime: startClock,
            linkedEvent: {
              eventId: inst.event.id,
              isRecurringInstance: inst.isRecurringInstance,
              occurrenceOriginalStartMs: inst.occurrenceOriginalStartMs,
              occurrenceOriginalStartDate: inst.occurrenceOriginalStartDate,
            },
          },
        });
        continue;
      }
    }
    mergedEvents.push(inst);
  }

  if (!tasksCalendar.visible) {
    return mergedEvents;
  }

  const remainingTasks = tasks.filter((t) => !consumedTaskIds.has(t.id));
  const taskInstances = expandTasksForRange(
    remainingTasks,
    tasksCalendar,
    viewerTz,
    renderDateKeys,
    taskDurations,
  );
  return [...mergedEvents, ...taskInstances];
}

export function expandTasksForRange(
  tasks: readonly CalendarTaskOverlay[],
  tasksCalendar: CalendarSource,
  viewerTz: string,
  renderDateKeys: readonly string[],
  taskDurations?: ReadonlyMap<string, number>,
): ExpandedEventInstance[] {
  if (!tasksCalendar.visible || tasks.length === 0 || renderDateKeys.length === 0) {
    return [];
  }
  const minDate = renderDateKeys[0]!;
  const maxDate = renderDateKeys[renderDateKeys.length - 1]!;
  const out: ExpandedEventInstance[] = [];

  for (const task of tasks) {
    if (!task.dueDate || task.dueDate < minDate || task.dueDate > maxDate) {
      continue;
    }

    const parsed = parseDateKey(task.dueDate);
    if (!parsed.year || !parsed.month || !parsed.day) {
      continue;
    }

    const completed = task.status === "completed";
    if (task.dueTime) {
      const [hh, mm] = task.dueTime.split(":").map(Number);
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
      const startMs = zonedPartsToUtcMs(
        { year: parsed.year, month: parsed.month, day: parsed.day, hour: hh, minute: mm, second: 0 },
        viewerTz,
      );
      const durationMins = Math.max(
        15,
        Math.min(720, taskDurations?.get(task.id) ?? DEFAULT_TASK_DURATION_MINUTES),
      );
      const endMs = startMs + durationMins * 60_000;
      out.push({
        instanceKey: `task:${task.id}:${task.dueDate}:${task.dueTime}`,
        event: {
          id: `task:${task.id}`,
          calendarId: tasksCalendar.id,
          provider: "tasks",
          externalId: null,
          icalUid: null,
          etag: null,
          title: task.title,
          description: task.notes,
          location: null,
          isAllDay: false,
          startMs,
          endMs,
          startDate: null,
          endDate: null,
          timezone: viewerTz,
          rrule: null,
          exdates: [],
          recurringEventId: null,
          originalStartMs: null,
          originalStartDate: null,
          status: completed ? "cancelled" : "confirmed",
          colorOverride: null,
          syncStatus: "local",
          deleted: false,
          remoteSnapshot: null,
          updatedAtMs: task.updatedAtMs,
        },
        calendar: tasksCalendar,
        startMs,
        endMs,
        isAllDay: false,
        startDate: null,
        endDate: null,
        isRecurringInstance: false,
        occurrenceOriginalStartMs: null,
        occurrenceOriginalStartDate: null,
        taskMeta: {
          taskId: task.id,
          listId: task.listId,
          listTitle: task.listTitle,
          completed,
          dueDate: task.dueDate,
          dueTime: task.dueTime,
        },
      });
    } else {
      const startDate = task.dueDate;
      const endDate = addDaysToDateKey(startDate, 1);
      const startMs = localDayStartMs(startDate, viewerTz);
      const endMs = localDayEndMs(startDate, viewerTz);
      out.push({
        instanceKey: `task:${task.id}:${startDate}`,
        event: {
          id: `task:${task.id}`,
          calendarId: tasksCalendar.id,
          provider: "tasks",
          externalId: null,
          icalUid: null,
          etag: null,
          title: task.title,
          description: task.notes,
          location: null,
          isAllDay: true,
          startMs,
          endMs,
          startDate,
          endDate,
          timezone: viewerTz,
          rrule: null,
          exdates: [],
          recurringEventId: null,
          originalStartMs: null,
          originalStartDate: null,
          status: completed ? "cancelled" : "confirmed",
          colorOverride: null,
          syncStatus: "local",
          deleted: false,
          remoteSnapshot: null,
          updatedAtMs: task.updatedAtMs,
        },
        calendar: tasksCalendar,
        startMs,
        endMs,
        isAllDay: true,
        startDate,
        endDate,
        isRecurringInstance: false,
        occurrenceOriginalStartMs: null,
        occurrenceOriginalStartDate: null,
        taskMeta: {
          taskId: task.id,
          listId: task.listId,
          listTitle: task.listTitle,
          completed,
          dueDate: task.dueDate,
          dueTime: null,
        },
      });
    }
  }

  return out;
}
