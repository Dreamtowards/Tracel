import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { desktopZh } from "../src/messages.zh";
import { createBrowserCalendarBackend } from "@tracel/calendar/local-backend";

test("desktop Chinese catalog includes calendar translations", () => {
  assert.equal(desktopZh["Calendar"], "日历");
  assert.equal(desktopZh["Week"], "周");
  assert.equal(desktopZh["Day"], "日");
  assert.equal(desktopZh["Today"], "今天");
});

test("packages/calendar stays decoupled from Tauri and Next.js", () => {
  const root = new URL("../../../packages/calendar/src/", import.meta.url);
  for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" }).filter((name) =>
    /\.(ts|tsx)$/.test(name),
  )) {
    const source = readFileSync(new URL(entry.replaceAll("\\", "/"), root), "utf8");
    assert.doesNotMatch(
      source,
      /(?:from\s*|import\s*\()\s*["'][^"']*(?:@tauri-apps|next\/|apps\/desktop|apps\/web)[^"']*["']/,
      entry,
    );
  }
});

test("browser preview calendar backend initializes local calendar without network", async () => {
  const backend = createBrowserCalendarBackend("desktop-test-cal");
  const boot = await backend.bootstrap();
  assert.equal(boot.calendars.length, 1);
  assert.equal(boot.calendars[0].provider, "local");
});
