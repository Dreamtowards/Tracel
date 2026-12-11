import assert from "node:assert/strict";
import test from "node:test";
import { defaultEventCalendar, selectableEventCalendars } from "../src/editorCalendars";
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

test("new events prefer the explicitly pinned default calendar as long as it is writable", () => {
  assert.equal(defaultEventCalendar(calendars, destination.id), destination);
  const hidden = { ...destination, isPrimary: false, visible: false };
  assert.equal(defaultEventCalendar([source, hidden], hidden.id), hidden);
});

test("unpinned new events prefer the visible primary calendar before other writable calendars", () => {
  const secondaryVisible = { ...destination, isPrimary: false, visible: true };
  const primaryVisible = { ...source, isPrimary: true, visible: true };
  const primaryHidden = { ...source, isPrimary: true, visible: false };
  const hidden = { ...destination, isPrimary: false, visible: false };
  assert.equal(defaultEventCalendar([secondaryVisible, primaryVisible], null), primaryVisible);
  assert.equal(defaultEventCalendar([primaryHidden, secondaryVisible], null), secondaryVisible);
  assert.equal(defaultEventCalendar([hidden, primaryHidden], null), primaryHidden);
});

test("new events fall back cleanly when the pinned default is unavailable", () => {
  const hidden = { ...destination, isPrimary: false, visible: false };
  const available = [hidden, readOnly, source];
  assert.equal(defaultEventCalendar(available, null), source);
  assert.equal(defaultEventCalendar(available, "removed"), source);
  assert.equal(defaultEventCalendar(available, readOnly.id), source);
  assert.equal(defaultEventCalendar([readOnly, hidden], null), hidden);
  assert.equal(defaultEventCalendar([readOnly], null), undefined);
});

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
