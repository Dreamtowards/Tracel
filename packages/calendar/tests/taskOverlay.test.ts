import assert from "node:assert/strict";
import test from "node:test";
import type { CalendarSource, CalendarTaskOverlay, ExpandedEventInstance } from "../src/model";
import {
  createTasksCalendarSource,
  expandTasksForRange,
  mergeTasksAndEventInstances,
} from "../src/taskOverlay";

test("expandTasksForRange projects dateless-time tasks as all-day and timed tasks as 30-minute events", () => {
  const tasks: CalendarTaskOverlay[] = [
    {
      id: "t-allday",
      listId: "l1",
      listTitle: "My Tasks",
      title: "All-day task",
      notes: null,
      status: "needsAction",
      dueDate: "2026-12-10",
      dueTime: null,
      updatedAtMs: 1000,
    },
    {
      id: "t-timed",
      listId: "l1",
      listTitle: "My Tasks",
      title: "Timed task",
      notes: "Bring laptop",
      status: "completed",
      dueDate: "2026-12-11",
      dueTime: "14:30",
      updatedAtMs: 1000,
    },
    {
      id: "t-outside",
      listId: "l1",
      listTitle: "My Tasks",
      title: "Outside range",
      notes: null,
      status: "needsAction",
      dueDate: "2026-12-20",
      dueTime: null,
      updatedAtMs: 1000,
    },
  ];

  const source = createTasksCalendarSource("Tasks", "UTC", true, false);
  const instances = expandTasksForRange(tasks, source, "UTC", [
    "2026-12-09",
    "2026-12-10",
    "2026-12-11",
  ]);

  assert.equal(instances.length, 2);

  const allDay = instances.find((i) => i.taskMeta?.taskId === "t-allday")!;
  assert.equal(allDay.isAllDay, true);
  assert.equal(allDay.startDate, "2026-12-10");
  assert.equal(allDay.endDate, "2026-12-11");
  assert.equal(allDay.taskMeta?.completed, false);

  const timed = instances.find((i) => i.taskMeta?.taskId === "t-timed")!;
  assert.equal(timed.isAllDay, false);
  assert.equal(timed.endMs - timed.startMs, 30 * 60_000);
  assert.equal(timed.taskMeta?.completed, true);

  const hiddenSource = createTasksCalendarSource("Tasks", "UTC", false, false);
  assert.equal(expandTasksForRange(tasks, hiddenSource, "UTC", ["2026-12-10"]).length, 0);
});

test("mergeTasksAndEventInstances converts matching timed calendar events into single timed tasks without all-day duplicates", () => {
  const primaryCal: CalendarSource = {
    id: "g-primary",
    accountId: "g-acc",
    provider: "google",
    externalId: "primary",
    name: "Primary",
    color: "#828bc2",
    timezone: "UTC",
    isPrimary: true,
    readOnly: false,
    visible: true,
    sortOrder: 0,
  };
  const startMs = Date.UTC(2026, 11, 11, 15, 30, 0);
  const endMs = Date.UTC(2026, 11, 11, 16, 45, 0);
  const timedGoogleEvent: ExpandedEventInstance = {
    instanceKey: "ev-test",
    event: {
      id: "ev-test",
      calendarId: primaryCal.id,
      provider: "google",
      externalId: "ext-1",
      icalUid: null,
      etag: null,
      title: "Test",
      description: null,
      location: null,
      isAllDay: false,
      startMs,
      endMs,
      startDate: null,
      endDate: null,
      timezone: "UTC",
      rrule: null,
      exdates: [],
      recurringEventId: null,
      originalStartMs: null,
      originalStartDate: null,
      status: "confirmed",
      colorOverride: null,
      syncStatus: "synced",
      deleted: false,
      remoteSnapshot: null,
      updatedAtMs: 1000,
    },
    calendar: primaryCal,
    startMs,
    endMs,
    isAllDay: false,
    startDate: null,
    endDate: null,
    isRecurringInstance: false,
    occurrenceOriginalStartMs: null,
    occurrenceOriginalStartDate: null,
  };

  const tasks: CalendarTaskOverlay[] = [
    {
      id: "task-test",
      listId: "l1",
      listTitle: "Tasks",
      title: "Test",
      notes: null,
      status: "needsAction",
      dueDate: "2026-12-11",
      dueTime: null,
      updatedAtMs: 1000,
    },
    {
      id: "task-allday",
      listId: "l1",
      listTitle: "Tasks",
      title: "年终 Presentation",
      notes: null,
      status: "completed",
      dueDate: "2026-12-11",
      dueTime: null,
      updatedAtMs: 1000,
    },
  ];

  const tasksSource = createTasksCalendarSource("Tasks", "UTC", true, false);
  const merged = mergeTasksAndEventInstances(
    [timedGoogleEvent],
    tasks,
    tasksSource,
    "UTC",
    ["2026-12-11"],
  );

  assert.equal(merged.length, 2);

  const testItem = merged.find((i) => i.taskMeta?.taskId === "task-test")!;
  assert.equal(testItem.isAllDay, false);
  assert.equal(testItem.endMs - testItem.startMs, 75 * 60_000);
  assert.equal(testItem.calendar.id, tasksSource.id);
  assert.equal(testItem.taskMeta?.dueTime, "15:30");
  assert.equal(testItem.taskMeta?.linkedEvent?.eventId, "ev-test");

  const presentation = merged.find((i) => i.taskMeta?.taskId === "task-allday")!;
  assert.equal(presentation.isAllDay, true);
  assert.equal(presentation.taskMeta?.completed, true);

  const hiddenTasksSource = createTasksCalendarSource("Tasks", "UTC", false, false);
  const mergedHidden = mergeTasksAndEventInstances(
    [timedGoogleEvent],
    tasks,
    hiddenTasksSource,
    "UTC",
    ["2026-12-11"],
  );
  assert.equal(mergedHidden.length, 0);

  // Also merge when a cached local dueTime is present on the task so it never splits into two items.
  const timedTaskWithEvent = mergeTasksAndEventInstances(
    [{ ...timedGoogleEvent, endMs: Date.UTC(2026, 11, 11, 18, 30, 0) }],
    [{ ...tasks[0]!, dueTime: "15:30" }],
    tasksSource,
    "UTC",
    ["2026-12-11"],
    new Map([["task-test", 120]]),
  );
  assert.equal(timedTaskWithEvent.length, 1);
  assert.equal(timedTaskWithEvent[0]!.endMs - timedTaskWithEvent[0]!.startMs, 180 * 60_000);
  assert.equal(timedTaskWithEvent[0]!.taskMeta?.taskId, "task-test");

  // Unlinked timed tasks respect custom duration overrides.
  const customDuration = expandTasksForRange(
    [{ ...tasks[0]!, dueTime: "10:00" }],
    tasksSource,
    "UTC",
    ["2026-12-11"],
    new Map([["task-test", 150]]),
  );
  assert.equal(customDuration.length, 1);
  assert.equal(customDuration[0]!.endMs - customDuration[0]!.startMs, 150 * 60_000);
});
