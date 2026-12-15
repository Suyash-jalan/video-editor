import type { Timeline } from '@cutline/schema';
import { clipEnd, duration } from '@cutline/timeline-engine';

export function changedDraftRange(
  base: Timeline,
  draft: Timeline,
  change: {
    added: string[];
    removed: string[];
    moved: string[];
    trimmed: string[];
    modified: string[];
  },
  marginTicks = 2 * 705600000,
) {
  const changedIds = new Set([
      ...change.added,
      ...change.removed,
      ...change.moved,
      ...change.trimmed,
      ...change.modified,
    ]),
    intervals: { startTicks: number; endTicks: number }[] = [];
  for (const clip of [...base.clips, ...draft.clips])
    if (changedIds.has(clip.id))
      intervals.push({
        startTicks: clip.startTicks,
        endTicks: clipEnd(clip, draft.settings.fps),
      });
  const baseCaptionIds = new Set(base.captions.map((caption) => caption.id));
  for (const caption of draft.captions)
    if (!baseCaptionIds.has(caption.id))
      intervals.push({
        startTicks: caption.startTicks,
        endTicks: caption.endTicks,
      });
  if (!intervals.length) return undefined;
  const max = duration(draft);
  return {
    startTicks: Math.max(
      0,
      Math.min(...intervals.map((interval) => interval.startTicks)) -
        marginTicks,
    ),
    endTicks: Math.min(
      max,
      Math.max(...intervals.map((interval) => interval.endTicks)) + marginTicks,
    ),
  };
}
