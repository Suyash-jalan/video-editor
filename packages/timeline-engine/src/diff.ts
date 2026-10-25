import type { Timeline } from '@cutline/schema';
import { clipEnd } from './time';
export function duration(timeline: Timeline) {
  return timeline.clips.reduce(
    (end, c) => Math.max(end, clipEnd(c, timeline.settings.fps)),
    0,
  );
}
export function diff(before: Timeline, after: Timeline) {
  const old = new Map(before.clips.map((c) => [c.id, c]));
  const next = new Map(after.clips.map((c) => [c.id, c]));
  const added = after.clips.filter((c) => !old.has(c.id)).map((c) => c.id);
  const removed = before.clips.filter((c) => !next.has(c.id)).map((c) => c.id);
  const moved = after.clips
    .filter((c) => {
      const prior = old.get(c.id);
      return (
        prior &&
        (prior.startTicks !== c.startTicks || prior.trackId !== c.trackId)
      );
    })
    .map((c) => c.id);
  const trimmed = after.clips
    .filter((c) => {
      const prior = old.get(c.id);
      return (
        prior && (prior.inTicks !== c.inTicks || prior.outTicks !== c.outTicks)
      );
    })
    .map((c) => c.id);
  const modified = after.clips
    .filter(
      (c) =>
        old.has(c.id) && JSON.stringify(old.get(c.id)) !== JSON.stringify(c),
    )
    .map((c) => c.id);
  return {
    added,
    removed,
    moved,
    trimmed,
    modified,
    durationDeltaTicks: duration(after) - duration(before),
    captionsAdded: after.captions.filter(
      (c) => !before.captions.some((p) => p.id === c.id),
    ).length,
  };
}
