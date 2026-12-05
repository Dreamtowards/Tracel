import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isPage, pageTitles, pageWindowUrl, windowPage } from "../src/pageWindowModel";
import { listenForPageNavigation, openPageWindow, returnToMain } from "../src/pageWindows";

test("window routes accept only known pages, each with an exact native capability", () => {
  const capability = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"));
  for (const page of Object.keys(pageTitles)) {
    assert.ok(isPage(page));
    assert.equal(windowPage(new URL(pageWindowUrl(page), "http://localhost/").search), page);
    assert.ok(capability.windows.includes(`page-${page}`));
  }
  for (const search of ["", "?windowPage=__proto__", "?windowPage=constructor", "?windowPage=unknown", "?windowPage=calendar%26url%3Dexternal"]) assert.equal(windowPage(search), null);
});

test("opening an existing page focuses it without navigation; returning accepts only owned windows", async t => {
  let opens = 0, focuses = 0, closed = false;
  const child = { get closed() { return closed; }, focus() { focuses++; } };
  const received: string[] = [];
  let receive: ((event: MessageEvent) => void) | undefined;
  const host = {
    location: { origin: "http://localhost:1420" },
    open(url: string, name: string) { opens++; assert.equal(url, "index.html?windowPage=calendar"); assert.equal(name, "tracel-page-calendar"); return child; },
    addEventListener(_name: string, callback: typeof receive) { receive = callback; },
    removeEventListener(_name: string, callback: typeof receive) { assert.equal(callback, receive); receive = undefined; },
  };
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: host, configurable: true });
  t.after(() => { if (descriptor) Object.defineProperty(globalThis, "window", descriptor); else Reflect.deleteProperty(globalThis, "window"); });
  await openPageWindow("calendar");
  await openPageWindow("calendar");
  assert.equal(opens, 1);
  assert.equal(focuses, 1);
  const stop = await listenForPageNavigation(page => received.push(page));
  const send = (origin: string, source: unknown, page: string) => receive!({ origin, source, data: { type: "page-window:navigate", page } } as MessageEvent);
  send(host.location.origin, {}, "calendar");
  send("https://other.example", child, "calendar");
  send(host.location.origin, child, "unknown");
  assert.deepEqual(received, []);
  send(host.location.origin, child, "metrics");
  assert.deepEqual(received, ["metrics"]);
  stop();
  assert.equal(receive, undefined);
  closed = true;
  await openPageWindow("calendar");
  assert.equal(opens, 2);
});

test("return to main posts navigation before closing the child", async t => {
  const calls: string[] = [];
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    location: { origin: "http://localhost:1420" },
    opener: { closed: false, postMessage(data: unknown, origin: string) { assert.deepEqual(data, { type: "page-window:navigate", page: "calendar" }); assert.equal(origin, "http://localhost:1420"); calls.push("navigate"); }, focus() { calls.push("focus"); } },
    close() { calls.push("close"); },
  } });
  t.after(() => { if (descriptor) Object.defineProperty(globalThis, "window", descriptor); else Reflect.deleteProperty(globalThis, "window"); });
  await returnToMain("calendar");
  assert.deepEqual(calls, ["navigate", "focus", "close"]);
});
