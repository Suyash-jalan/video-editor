import { emptyTimeline, type Asset, type Timeline } from '@cutline/schema';
import {
  clipEnd,
  duration,
  frameTicks,
  snapToFrame,
} from '@cutline/timeline-engine';
import { captionsFor, sentences, TPS, type Range } from './tools';
import type { Context } from './planner';
export interface Highlight extends Range {
  title: string;
  hook: string;
  reason: string;
  score: number;
}
export interface ShortDraft {
  id: string;
  name: string;
  timeline: Timeline;
  reason: string;
  status: 'draft' | 'committed' | 'rejected';
  projectId?: string;
}
export const localWords = (context: Context) =>
  captionsFor(context.timeline, context.transcripts).flatMap((c) => c.words);
export function highlights(
  context: Context,
  count = 3,
  minSec = 15,
  maxSec = 60,
): Highlight[] {
  const total = duration(context.timeline),
    bucket = total / count;
  if (bucket < minSec * TPS)
    throw new Error(
      `Need at least ${count * minSec} seconds for ${count} non-overlapping highlights`,
    );
  const lines = sentences(localWords(context)),
    result: Highlight[] = [];
  for (let index = 0; index < count; index++) {
    const begin = index * bucket,
      end = Math.min(total, (index + 1) * bucket),
      eligible = lines.filter(
        (line) =>
          line.startTicks >= begin && line.startTicks + minSec * TPS <= end,
      );
    const score = (text: string) =>
      text.split(/\s+/).length / 10 +
      (
        text.match(
          /\b(why|how|important|mistake|secret|best|first|finally)\b/gi,
        ) ?? []
      ).length *
        2;
    const best = [...eligible].sort((a, b) => score(b.text) - score(a.text))[0],
      start = snapToFrame(
        best?.startTicks ?? begin,
        context.timeline.settings.fps,
      ),
      stop = snapToFrame(
        Math.min(end, start + maxSec * TPS),
        context.timeline.settings.fps,
      );
    result.push({
      startTicks: start,
      endTicks: stop,
      title: best?.text.slice(0, 72) ?? `Highlight ${index + 1}`,
      hook: best?.text ?? '',
      reason: best
        ? 'Sentence-aligned eligible window ranked by clarity/hook keyword heuristics'
        : 'Evenly spaced scene window fallback; no eligible transcript sentence',
      score: best ? score(best.text) : 0,
    });
  }
  return result;
}
function centerCrop(asset: Asset) {
  if (!asset.width || !asset.height) return undefined;
  const width = Math.max(
      2,
      Math.floor(Math.min(asset.width, (asset.height * 9) / 16) / 2) * 2,
    ),
    height = Math.max(
      2,
      Math.floor(Math.min(asset.height, (asset.width * 16) / 9) / 2) * 2,
    );
  return {
    x: Math.max(0, Math.floor((asset.width - width) / 4) * 2),
    y: Math.max(0, Math.floor((asset.height - height) / 4) * 2),
    width,
    height,
  };
}
export function makeShorts(context: Context, count = 3): ShortDraft[] {
  const windows = highlights(context, count),
    frame = frameTicks(context.timeline.settings.fps),
    assetMap = new Map(context.assets.map((a) => [a.id, a]));
  return windows.map((window, index) => {
    const timeline = emptyTimeline(`short-${index}`);
    timeline.projectId = context.timeline.projectId;
    timeline.settings = {
      ...context.timeline.settings,
      width: 1080,
      height: 1920,
    };
    timeline.tracks = context.timeline.tracks.map((t) => ({
      ...t,
      locked: false,
    }));
    timeline.clips = context.timeline.clips
      .filter(
        (c) =>
          c.startTicks < window.endTicks &&
          clipEnd(c, context.timeline.settings.fps) > window.startTicks,
      )
      .map((c) => {
        if (c.assetId === context.referenceAssetId || c.meta.protected)
          throw new Error(
            'Reference or protected footage cannot be repurposed into a Short',
          );
        const asset = assetMap.get(c.assetId)!,
          start = Math.max(window.startTicks, c.startTicks),
          end = Math.min(
            window.endTicks,
            clipEnd(c, context.timeline.settings.fps),
          ),
          crop = centerCrop(asset);
        return {
          ...c,
          id: `short-${index}-${c.id.slice(0, 80)}`,
          startTicks: start - window.startTicks,
          inTicks: snapToFrame(
            c.inTicks + (start - c.startTicks) * c.speed,
            timeline.settings.fps,
          ),
          outTicks: Math.min(
            Math.floor(asset.durationTicks / frame) * frame,
            snapToFrame(
              c.inTicks + (end - c.startTicks) * c.speed,
              timeline.settings.fps,
            ),
          ),
          fades: { inTicks: 0, outTicks: 0 },
          effects: c.effects.map((effect) =>
            effect.type === 'duck'
              ? {
                  ...effect,
                  ranges: effect.ranges
                    .filter(
                      (r) =>
                        r.startTicks < window.endTicks &&
                        r.endTicks > window.startTicks,
                    )
                    .map((r) => ({
                      startTicks: Math.max(0, r.startTicks - window.startTicks),
                      endTicks:
                        Math.min(window.endTicks, r.endTicks) -
                        window.startTicks,
                    })),
                }
              : effect,
          ),
          transform: { ...c.transform, ...(crop ? { crop } : {}) },
          meta: { origin: 'agent' as const },
        };
      });
    timeline.captions = captionsFor(timeline, context.transcripts, 'bold');
    return {
      id: `short-${index}`,
      name: `Short ${index + 1} · ${window.title.slice(0, 60)}`,
      timeline,
      reason: `${window.reason}. Center crop fallback; face tracking was not performed.`,
      status: 'draft',
    };
  });
}
