import type { Asset, Clip, Timeline } from '@cutline/schema';
import {
  assertValid,
  clipEnd,
  duration,
  frameTicks,
  snapToFrame,
} from '@cutline/timeline-engine';
export const ENGINE_VERSION = 'cutline-render-1';
export const presets = {
  'youtube-1080p': { width: 1920, height: 1080, crf: 20 },
  'shorts-1080x1920': { width: 1080, height: 1920, crf: 20 },
  'draft-540p': { width: 960, height: 540, crf: 28 },
} as const;
export type Preset = keyof typeof presets;
export interface RenderClip {
  clip: Clip;
  sourceStartTicks: number;
  sourceEndTicks: number;
  offsetTicks: number;
  durationTicks: number;
  elapsedTicks: number;
  totalTicks: number;
  checksum: string;
  kind: Asset['kind'];
}
export interface RenderSegment {
  index: number;
  startTicks: number;
  endTicks: number;
  clips: RenderClip[];
  captions: Timeline['captions'];
  fingerprint: string;
}
export interface RenderPlan {
  engineVersion: string;
  preset: Preset;
  width: number;
  height: number;
  fps: Timeline['settings']['fps'];
  startTicks: number;
  endTicks: number;
  segments: RenderSegment[];
  timeline: Timeline;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}
export function compile(
  timeline: Timeline,
  assets: Asset[],
  preset: Preset,
  range?: { startTicks: number; endTicks: number },
): RenderPlan {
  assertValid(timeline, assets);
  const selected = presets[preset];
  if (!selected) throw new Error('Unknown render preset');
  const start = snapToFrame(range?.startTicks ?? 0, timeline.settings.fps),
    end = snapToFrame(
      range?.endTicks ?? duration(timeline),
      timeline.settings.fps,
    );
  if (end <= start || end > duration(timeline))
    throw new Error('Render range must be positive and inside the timeline');
  const frame = frameTicks(timeline.settings.fps),
    segmentLength = Math.round((15 * 705600000) / frame) * frame;
  const boundaries = new Set([start, end]);
  for (let t = start + segmentLength; t < end; t += segmentLength)
    boundaries.add(t);
  for (const clip of timeline.clips)
    for (const t of [clip.startTicks, clipEnd(clip, timeline.settings.fps)])
      if (t > start && t < end) boundaries.add(t);
  const points = [...boundaries].sort((a, b) => a - b),
    assetMap = new Map(assets.map((a) => [a.id, a]));
  const tracks = new Map(timeline.tracks.map((t) => [t.id, t]));
  const segments = points
    .slice(0, -1)
    .map((segmentStart, index): RenderSegment => {
      const segmentEnd = points[index + 1]!;
      const clips = timeline.clips
        .filter(
          (c) =>
            ['video', 'broll'].includes(tracks.get(c.trackId)!.kind) &&
            c.startTicks < segmentEnd &&
            clipEnd(c, timeline.settings.fps) > segmentStart,
        )
        .sort(
          (a, b) =>
            tracks.get(a.trackId)!.order - tracks.get(b.trackId)!.order ||
            a.id.localeCompare(b.id, 'en'),
        )
        .map((clip) => {
          const first = Math.max(segmentStart, clip.startTicks),
            last = Math.min(segmentEnd, clipEnd(clip, timeline.settings.fps)),
            asset = assetMap.get(clip.assetId)!;
          return {
            clip,
            sourceStartTicks: Math.round(
              clip.inTicks + (first - clip.startTicks) * clip.speed,
            ),
            sourceEndTicks: Math.min(
              clip.outTicks,
              Math.round(clip.inTicks + (last - clip.startTicks) * clip.speed),
            ),
            offsetTicks: first - segmentStart,
            durationTicks: last - first,
            elapsedTicks: first - clip.startTicks,
            totalTicks: clipEnd(clip, timeline.settings.fps) - clip.startTicks,
            checksum: asset.checksum,
            kind: asset.kind,
          };
        });
      const captions = timeline.captions.filter(
        (c) => c.startTicks < segmentEnd && c.endTicks > segmentStart,
      );
      const fingerprint = canonical({
        engine: ENGINE_VERSION,
        preset,
        settings: timeline.settings,
        segmentStart,
        segmentEnd,
        clips: clips.map(
          ({
            clip,
            checksum,
            sourceStartTicks,
            sourceEndTicks,
            offsetTicks,
            durationTicks,
            elapsedTicks,
            totalTicks,
            kind,
          }) => ({
            assetId: clip.assetId,
            checksum,
            kind,
            sourceStartTicks,
            sourceEndTicks,
            offsetTicks,
            durationTicks,
            speed: clip.speed,
            transform: clip.transform,
            effects: clip.effects.filter((e) => e.type === 'brightness'),
            fades: clip.fades,
            ...(clip.fades.inTicks || clip.fades.outTicks
              ? { elapsedTicks, totalTicks }
              : {}),
          }),
        ),
        captions,
      });
      return {
        index,
        startTicks: segmentStart,
        endTicks: segmentEnd,
        clips,
        captions,
        fingerprint,
      };
    });
  return {
    engineVersion: ENGINE_VERSION,
    preset,
    ...selected,
    fps: timeline.settings.fps,
    startTicks: start,
    endTicks: end,
    segments,
    timeline,
  };
}
