import assert from "node:assert/strict";
import test from "node:test";
import { createBrowserCalendarBackend } from "../src/localBackend";

test("browser local calendar backend supports calendars, events, and recurring scopes", async () => {
  const backend = createBrowserCalendarBackend("test-cal");
  const boot = await backend.bootstrap();
  assert.equal(boot.calendars.length, 1);
  assert.equal(backend.supportsGoogleOAuth, false);

  const workCal = await backend.createCalendar({ name: "Work", color: "#79d8bd" });
  const start = Date.UTC(2026, 11, 1, 9, 0, 0);
  const master = await backend.createEvent({
    calendarId: workCal.id,
    title: "Standup",
    isAllDay: false,
    startMs: start,
    endMs: start + 1_800_000,
    timezone: "UTC",
    rrule: "FREQ=DAILY;COUNT=5",
  });

  const occ2 = start + 86_400_000;
  const exc = await backend.updateEvent(
    master.id,
    { title: "Standup Special" },
    "this",
    occ2,
  );
  assert.equal(exc.recurringEventId, master.id);
  assert.equal(exc.title, "Standup Special");

  const occ4 = start + 3 * 86_400_000;
  await backend.deleteEvent(master.id, "following", occ4);
  const events = await backend.listEvents(start - 86_400_000, start + 10 * 86_400_000);
  const updatedMaster = events.find((e) => e.id === master.id)!;
  assert.match(updatedMaster.rrule!, /UNTIL=/);
});
