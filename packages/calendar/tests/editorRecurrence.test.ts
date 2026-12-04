import assert from "node:assert/strict";
import test from "node:test";
import { buildRRuleFromPreset, detectRepeatPreset, repeatUntilDate } from "../src/editorRecurrence";

test("saving other fields preserves recurrence verbatim, including counts and unsupported constraints", () => {
  for (const rule of [
    "FREQ=DAILY;COUNT=10",
    "FREQ=DAILY;BYMONTH=8",
    "FREQ=MONTHLY;BYDAY=MO;BYSETPOS=-1",
    "RRULE:FREQ=WEEKLY;BYDAY=TU;WKST=SU;UNTIL=20260801T040000Z",
    "FREQ=DAILY;UNTIL=20260801T040000Z",
  ]) {
    assert.equal(buildRRuleFromPreset(detectRepeatPreset(rule), repeatUntilDate(rule, "Asia/Shanghai"), rule, "Asia/Shanghai", false), rule);
  }
  assert.equal(detectRepeatPreset("FREQ=DAILY;COUNT=10"), "custom");
  assert.equal(detectRepeatPreset("FREQ=DAILY;BYMONTH=8"), "custom");
});

test("changing the end preserves weekdays and uses the event timezone", () => {
  assert.equal(buildRRuleFromPreset("weekly", "2026-08-01", "FREQ=WEEKLY;BYDAY=TU;WKST=SU", "Asia/Shanghai", false),
    "FREQ=WEEKLY;BYDAY=TU;WKST=SU;UNTIL=20260801T155959Z");
  assert.equal(buildRRuleFromPreset("daily", "2026-03-08", null, "America/New_York", false),
    "FREQ=DAILY;UNTIL=20260309T035959Z");
  assert.equal(buildRRuleFromPreset("daily", "2026-08-01", null, "Asia/Shanghai", true),
    "FREQ=DAILY;UNTIL=20260801");
  assert.equal(repeatUntilDate("FREQ=DAILY;UNTIL=20260309T035959Z", "America/New_York"), "2026-03-08");
});

test("explicitly removing an end or changing the repeat preset replaces that setting", () => {
  assert.equal(buildRRuleFromPreset("daily", "", "FREQ=DAILY;UNTIL=20260801T040000Z", "Asia/Shanghai", false), "FREQ=DAILY");
  assert.equal(buildRRuleFromPreset("weekly", "", "FREQ=DAILY;COUNT=10", "UTC", false), "FREQ=WEEKLY");
  assert.equal(buildRRuleFromPreset("none", "", "FREQ=DAILY", "UTC", false), null);
});
