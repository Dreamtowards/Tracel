import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CalendarPrivacy,
  PrivateInput,
  PrivateTextarea,
} from "../src/CalendarPrivacy";

test("private controls retain editable real values and paint a separate inert private display", () => {
  const props = {
    id: "event-title",
    value: "真实标题",
    placeholder: "Add title",
    onChange: () => {},
  };
  for (const control of [
    createElement(PrivateInput, props),
    createElement(PrivateTextarea, props),
  ]) {
    const markup = renderToStaticMarkup(
      createElement(CalendarPrivacy, {
        preferences: { mode: "mask", preserveLeading: 1 },
        children: control,
      }),
    );
    assert.ok(markup.includes('id="event-title"'));
    assert.ok(markup.includes("cal-private-raw"));
    assert.ok(markup.includes("真实标题"));
    assert.ok(markup.includes("真***"));
    assert.ok(markup.includes('aria-hidden="true"'));
    assert.ok(markup.includes('tabindex="-1"'));
    assert.equal((markup.match(/id="event-title"/g) ?? []).length, 1);
  }
});

test("disabled recording privacy renders ordinary controls without a replacement layer", () => {
  const markup = renderToStaticMarkup(
    createElement(PrivateInput, { value: "真实标题", onChange: () => {} }),
  );
  assert.ok(markup.includes("真实标题"));
  assert.ok(!markup.includes("cal-private-"));
});
