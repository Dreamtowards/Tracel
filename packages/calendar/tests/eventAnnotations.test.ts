import assert from "node:assert/strict";
import test from "node:test";
import {
  collectEventTagStats,
  eventHasTag,
  formatEventDescription,
  parseEventDescription,
  parseEventTitle,
  toggleEventTitleStrike,
} from "../src/eventAnnotations";

test("parseEventTitle and toggleEventTitleStrike strip and wrap ~~...~~ cleanly", () => {
  assert.deepEqual(parseEventTitle("Normal title"), {
    displayTitle: "Normal title",
    struck: false,
  });
  assert.deepEqual(parseEventTitle("~~Failed attempt~~"), {
    displayTitle: "Failed attempt",
    struck: true,
  });
  assert.equal(toggleEventTitleStrike("Fix bug"), "~~Fix bug~~");
  assert.equal(toggleEventTitleStrike("~~Fix bug~~"), "Fix bug");
  assert.equal(toggleEventTitleStrike("Fix bug", true), "~~Fix bug~~");
  assert.equal(toggleEventTitleStrike("~~Fix bug~~", true), "~~Fix bug~~");
  assert.equal(toggleEventTitleStrike("Fix bug", false), "Fix bug");
});

test("parseEventDescription parses trailing [tagA, tagB][tagC][prop: value] and preserves body", () => {
  const parsed = parseEventDescription(
    "Investigate sync failure\n\n[tagA, tagB][tagC][prop: value]",
  );
  assert.equal(parsed.body, "Investigate sync failure");
  assert.deepEqual(parsed.tags, ["tagA", "tagB", "tagC"]);
  assert.deepEqual(parsed.props, [{ key: "prop", value: "value" }]);

  const spaced = parseEventDescription("Notes\n[work, 复盘] [project: Tracel] [cost: 2h]");
  assert.equal(spaced.body, "Notes");
  assert.deepEqual(spaced.tags, ["work", "复盘"]);
  assert.deepEqual(spaced.props, [
    { key: "project", value: "Tracel" },
    { key: "cost", value: "2h" },
  ]);

  const onlyTags = parseEventDescription("[tagA, tagB][prop: value]");
  assert.equal(onlyTags.body, "");
  assert.deepEqual(onlyTags.tags, ["tagA", "tagB"]);
  assert.deepEqual(onlyTags.props, [{ key: "prop", value: "value" }]);
});

test("parseEventDescription ignores brackets when last non-whitespace char is not ] or mid-word", () => {
  const punctuated = parseEventDescription("See [notes].");
  assert.equal(punctuated.body, "See [notes].");
  assert.deepEqual(punctuated.tags, []);
  assert.deepEqual(punctuated.props, []);

  const markdownLink = parseEventDescription("[Tracel](https://example.com)");
  assert.equal(markdownLink.body, "[Tracel](https://example.com)");
  assert.deepEqual(markdownLink.tags, []);

  const indexing = parseEventDescription("Check arr[0]");
  assert.equal(indexing.body, "Check arr[0]");
  assert.deepEqual(indexing.tags, []);

  const urlInBracket = parseEventDescription("[https://example.com]");
  assert.deepEqual(urlInBracket.props, []);
  assert.deepEqual(urlInBracket.tags, ["https://example.com"]);
});

test("formatEventDescription serializes cleanly and round-trips", () => {
  assert.equal(formatEventDescription("Body text", ["tagA", "tagB"], [{ key: "prop", value: "value" }]), "Body text\n\n[tagA, tagB][prop: value]");
  assert.equal(formatEventDescription("", ["tagA", "tagA", "tagB"], []), "[tagA, tagB]");
  assert.equal(formatEventDescription("Body only", [], []), "Body only");
  assert.equal(formatEventDescription("", [], []), null);
});

test("eventHasTag and collectEventTagStats aggregate case-insensitively", () => {
  const events = [
    { description: "A\n[Work, bug][p: 1]" },
    { description: "B\n[work]" },
    { description: "C\n[plain]." },
  ];
  assert.equal(eventHasTag(events[0]!.description, "work"), true);
  assert.equal(eventHasTag(events[2]!.description, "plain"), false);
  assert.deepEqual(collectEventTagStats(events), [
    { tag: "Work", count: 2 },
    { tag: "bug", count: 1 },
  ]);
});
