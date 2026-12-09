import { intervalIndex } from "./intervalIndex";
import type { Application, BackgroundLifetime } from "./model";

const maxBackgroundTracks = 50;

export function backgroundTracks(apps: Application[], lifetimes: BackgroundLifetime[]) {
  const groups = new Map<string, { intervals: BackgroundLifetime[]; duration: number }>();
  for (const lifetime of lifetimes) {
    let group = groups.get(lifetime.appId);
    if (!group) {
      group = { intervals: [], duration: 0 };
      groups.set(lifetime.appId, group);
    }
    group.intervals.push(lifetime);
    group.duration += lifetime.end - lifetime.start;
  }
  const candidates = apps.filter(app => groups.has(app.id));
  const total = candidates.length;
  if (total > maxBackgroundTracks) {
    candidates.sort((a, b) => groups.get(b.id)!.duration - groups.get(a.id)!.duration
      || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }
  const shown = candidates.slice(0, maxBackgroundTracks);
  return {
    apps: shown,
    intervals: new Map(shown.map(app => [app.id, intervalIndex(groups.get(app.id)!.intervals)])),
    total,
  };
}
