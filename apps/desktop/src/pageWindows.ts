import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { nativeClient } from "./native";
import type { Page } from "./Navigation";
import { isPage, pageWindowUrl } from "./pageWindowModel";

const children = new Map<Page, Window>();
const navigationEvent = "page-window:navigate";

export async function openPageWindow(page: Page): Promise<void> {
  if (nativeClient) return invoke("open_page_window", { page });
  const existing = children.get(page);
  if (existing && !existing.closed) { existing.focus(); return; }
  const child = window.open(pageWindowUrl(page), `tracel-page-${page}`, "width=1100,height=800");
  if (!child) throw new Error("The browser blocked the new window.");
  children.set(page, child);
}

export async function returnToMain(page: Page): Promise<void> {
  if (nativeClient) return invoke("return_page_to_main", { page });
  if (!window.opener || window.opener.closed) throw new Error("The main window is closed.");
  window.opener.postMessage({ type: navigationEvent, page }, window.location.origin);
  window.opener.focus();
  window.close();
}

export async function listenForPageNavigation(onNavigate: (page: Page) => void): Promise<() => void> {
  if (nativeClient) return listen<Page>(navigationEvent, event => { if (isPage(event.payload)) onNavigate(event.payload); });
  const receive = (event: MessageEvent) => {
    if (event.origin === window.location.origin && event.data?.type === navigationEvent
      && isPage(event.data.page) && [...children.values()].includes(event.source as Window)) onNavigate(event.data.page);
  };
  window.addEventListener("message", receive);
  return () => window.removeEventListener("message", receive);
}
