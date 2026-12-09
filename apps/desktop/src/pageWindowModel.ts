import type { Page } from "./Navigation";

export const pageTitles = {
  timeline: "Timeline", calendar: "Calendar", tasks: "Google Tasks", worldtime: "World time", quota: "AI quota", island: "灵动岛",
  visualizer: "Music visualizer", metrics: "Data sources", utilities: "Utilities", audio: "Audio", settings: "Settings",
} satisfies Record<Page, string>;

export function isPage(value: unknown): value is Page {
  return typeof value === "string" && Object.hasOwn(pageTitles, value);
}

export function windowPage(search: string): Page | null {
  const page = new URLSearchParams(search).get("windowPage");
  return isPage(page) ? page : null;
}

export function pageWindowUrl(page: Page): string {
  return `index.html?windowPage=${page}`;
}
