import assert from "node:assert/strict";
import test from "node:test";
import { createBrowserCalendarBackend } from "../src/localBackend";

test("browser calendar subscriptions refresh for another window's writes and release storage listeners", async t => {
  const descriptors = ["window", "localStorage"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const host = new EventTarget();
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  Object.defineProperty(globalThis, "window", { value: host, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  t.after(() => { for (const [key, descriptor] of descriptors) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } });
  const backend = createBrowserCalendarBackend("window-test");
  let notifications = 0;
  const stop = backend.subscribe!(() => { notifications++; });
  const emit = (key: string) => host.dispatchEvent(Object.assign(new Event("storage"), { key, storageArea: storage }));
  emit("other-key");
  assert.equal(notifications, 0);
  await createBrowserCalendarBackend("window-test").createCalendar({ name: "Other window", color: "#79d8bd" });
  emit("window-test");
  assert.equal(notifications, 1);
  assert.ok((await backend.bootstrap()).calendars.some(calendar => calendar.name === "Other window"));
  stop();
  emit("window-test");
  assert.equal(notifications, 1);
});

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
