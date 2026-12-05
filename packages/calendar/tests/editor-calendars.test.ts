import assert from "node:assert/strict";
import test from "node:test";
import { selectableEventCalendars } from "../src/editorCalendars";
import type { CalendarSource } from "../src/model";

const source: CalendarSource = {
  id: "source",
  accountId: "google-a",
  provider: "google",
  externalId: "source",
  name: "Source",
  color: "#55b080",
  timezone: "UTC",
  isPrimary: true,
  readOnly: false,
  visible: true,
  sortOrder: 0,
};
const destination = { ...source, id: "destination", name: "Destination" };
const otherAccount = { ...source, id: "other-account", accountId: "google-b" };
const local = { ...source, id: "local", accountId: "local", provider: "local" };
const readOnly = { ...source, id: "readonly", readOnly: true };
const calendars = [source, destination, otherAccount, local, readOnly];

test("new events can choose any writable calendar; existing events keep supported move destinations", () => {
  assert.deepEqual(selectableEventCalendars(calendars), [
    source,
    destination,
    otherAccount,
    local,
  ]);
  assert.deepEqual(
    selectableEventCalendars(calendars, {
      calendar: source,
      isRecurring: false,
    }),
    [source, destination],
  );
  assert.deepEqual(
    selectableEventCalendars(calendars, {
      calendar: local,
      isRecurring: false,
    }),
    [local],
  );
});

test("recurring and read-only events retain their source calendar", () => {
  assert.deepEqual(
    selectableEventCalendars(calendars, {
      calendar: source,
      isRecurring: true,
    }),
    [source],
  );
  assert.deepEqual(
    selectableEventCalendars(calendars, {
      calendar: readOnly,
      isRecurring: false,
    }),
    [readOnly],
  );
});
