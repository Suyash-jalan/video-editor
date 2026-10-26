import { type Asset, type Decision, type Op } from '@cutline/schema';
import {
  applyGroup,
  clipEnd,
  duration,
  frameTicks,
  snapToFrame,
} from '@cutline/timeline-engine';
import { mergeRanges, sentences, similarity, TPS, type Range } from './tools';
import type { Context } from './planner';
import {
  localWords,
  makeShorts,
  highlights,
  type ShortDraft,
  type Highlight,
} from './highlights';
export {
  makeShorts,
  highlights,
  type ShortDraft,
  type Highlight,
} from './highlights';
function speechRanges(context: Context): Range[] {
  const words = localWords(context);
  if (words.length)
    return mergeRanges(
      words.map((w) => ({
        startTicks: Math.max(0, w.startTicks - 0.1 * TPS),
        endTicks: w.endTicks + 0.2 * TPS,
      })),
    );
  const track = context.timeline.tracks.find((t) => t.kind === 'video');
  return mergeRanges(
    context.timeline.clips
      .filter(
        (c) =>
          c.trackId === track?.id &&
          context.assets.find((a) => a.id === c.assetId)?.hasAudio,
      )
      .map((c) => ({
        startTicks: c.startTicks,
        endTicks: clipEnd(c, context.timeline.settings.fps),
      })),
  );
}
export function referenceProfile(
  asset: Asset,
  scenes: { startTicks: number; endTicks: number }[],
) {
  const lengths = scenes
    .map((s) => (s.endTicks - s.startTicks) / TPS)
    .sort((a, b) => a - b);
  return {
    assetId: asset.id,
    aspect: asset.width && asset.height ? asset.width / asset.height : null,
    averageShotSec: lengths.length
      ? lengths.reduce((a, b) => a + b, 0) / lengths.length
      : null,
    medianShotSec: lengths.length
      ? lengths[Math.floor(lengths.length / 2)]!
      : null,
    cutsPerMinute: asset.durationTicks
      ? Math.max(0, scenes.length - 1) / (asset.durationTicks / TPS / 60)
      : 0,
    captionTraits: null,
    musicTempo: null,
    brollRatio: null,
    note: 'Measured scene pacing only; unavailable visual/audio style traits are null. Reference assets are never inserted.',
  };
}
export function creative(context: Context, decision: Decision) {
  const ops: Op[] = [],
    warnings: string[] = [],
    extra: {
      shorts?: ShortDraft[];
      highlights?: Highlight[];
      reference?: ReturnType<typeof referenceProfile>;
    } = {};
  let timeline = context.timeline;
  const apply = (items: Op[]) => {
    ops.push(...items);
    timeline = applyGroup(timeline, items, context.assets).timeline;
  };
  if (decision.actions.includes('audio_cleanup'))
    apply(
      timeline.clips
        .filter((c) => context.assets.find((a) => a.id === c.assetId)?.hasAudio)
        .map((c) => ({
          type: 'setClipProps',
          clipId: c.id,
          props: {
            effects: [
              ...c.effects.filter((e) => e.type !== 'denoise'),
              { type: 'denoise', amount: 0.5 },
            ],
          },
        })),
    );
  if (decision.actions.includes('chapters')) {
    const lines = sentences(localWords({ ...context, timeline })),
      spacing = 120 * TPS;
    let last = -spacing;
    const markers = lines
      .filter((line) => {
        if (line.startTicks - last < spacing) return false;
        last = line.startTicks;
        return true;
      })
      .map((line, i) => ({
        type: 'addMarker' as const,
        marker: {
          id: `chapter-${timeline.version}-${i}`,
          timeTicks: line.startTicks,
          label: line.text.slice(0, 100),
        },
      }));
    if (markers.length) apply(markers);
    else warnings.push('No transcript words available for chapters');
  }
  if (decision.actions.includes('broll')) {
    const used = new Set(timeline.clips.map((c) => c.assetId)),
      candidates = context.assets.filter(
        (a) =>
          !used.has(a.id) &&
          a.id !== context.referenceAssetId &&
          a.status === 'ready' &&
          ['video', 'image', 'generated'].includes(a.kind) &&
          a.license?.name,
      );
    const text = localWords({ ...context, timeline })
      .map((w) => w.text)
      .join(' ');
    candidates.sort(
      (a, b) =>
        similarity(
          `${String(b.meta.name ?? '')} ${
            context.scenes
              ?.filter((s) => s.assetId === b.id)
              .map((s) => s.description ?? '')
              .join(' ')
              .slice(0, 4000) ?? ''
          }`,
          text,
        ) -
        similarity(
          `${String(a.meta.name ?? '')} ${
            context.scenes
              ?.filter((s) => s.assetId === a.id)
              .map((s) => s.description ?? '')
              .join(' ')
              .slice(0, 4000) ?? ''
          }`,
          text,
        ),
    );
    if (!candidates.length)
      warnings.push(
        'No eligible licensed B-roll in the project library; no stock assets were invented',
      );
    else {
      let track = timeline.tracks.find((t) => t.kind === 'broll' && !t.locked);
      if (!track) {
        track = {
          id: `broll-${timeline.version}-${timeline.tracks.length}`,
          kind: 'broll',
          name: 'B-roll',
          order: timeline.tracks.length,
          locked: false,
          muted: false,
          gainDb: 0,
        };
        apply([{ type: 'addTrack', track }]);
      }
      const total = duration(timeline),
        budget = Math.max(
          0,
          total * 0.2 -
            timeline.clips
              .filter(
                (c) =>
                  timeline.tracks.find((t) => t.id === c.trackId)?.kind ===
                  'broll',
              )
              .reduce(
                (sum, c) =>
                  sum + clipEnd(c, timeline.settings.fps) - c.startTicks,
                0,
              ),
        ),
        count = Math.min(candidates.length, 4),
        frame = frameTicks(timeline.settings.fps);
      let usedTicks = 0;
      for (let i = 0; i < count; i++) {
        const asset = candidates[i]!,
          length =
            Math.floor(
              Math.min(3 * TPS, asset.durationTicks, budget - usedTicks) /
                frame,
            ) * frame,
          start = snapToFrame(
            (total * (i + 1)) / (count + 1),
            timeline.settings.fps,
          );
        if (
          length < frame ||
          start + length > total ||
          timeline.clips.some(
            (c) =>
              c.trackId === track!.id &&
              c.startTicks < start + length &&
              clipEnd(c, timeline.settings.fps) > start,
          )
        )
          continue;
        apply([
          {
            type: 'insertClip',
            clip: {
              id: `broll-${timeline.version}-${i}-${asset.id.slice(0, 48)}`,
              trackId: track.id,
              assetId: asset.id,
              startTicks: start,
              inTicks: 0,
              outTicks: length,
              speed: 1,
              volumeDb: -96,
              fades: {
                inTicks: Math.min(frame, length / 2),
                outTicks: Math.min(frame, length / 2),
              },
              transform: { x: 0, y: 0, scale: 1, rotation: 0 },
              effects: [],
              meta: { origin: 'agent' },
            },
          },
        ]);
        usedTicks += length;
      }
    }
  }
  if (decision.actions.includes('music')) {
    const music = context.assets.find(
      (a) =>
        ['music', 'audio'].includes(a.kind) &&
        a.license?.name &&
        a.id !== context.referenceAssetId,
    );
    if (!music)
      warnings.push('No licensed music asset available; no audio was invented');
    else {
      const id = `music-${timeline.version}-${timeline.tracks.length}`,
        frame = frameTicks(timeline.settings.fps),
        length =
          Math.floor(
            Math.min(duration(timeline), music.durationTicks) / frame,
          ) * frame;
      if (length > 0) {
        apply([
          {
            type: 'addTrack',
            track: {
              id,
              kind: 'music',
              name: 'Music (ducked)',
              order: timeline.tracks.length,
              locked: false,
              muted: false,
              gainDb: 0,
            },
          },
          {
            type: 'insertClip',
            clip: {
              id: `${id}-clip`,
              assetId: music.id,
              trackId: id,
              startTicks: 0,
              inTicks: 0,
              outTicks: length,
              speed: 1,
              volumeDb: -20,
              fades: {
                inTicks: Math.min(length / 4, 0.5 * TPS),
                outTicks: Math.min(length / 4, 0.5 * TPS),
              },
              transform: { x: 0, y: 0, scale: 1, rotation: 0 },
              effects: [
                {
                  type: 'duck',
                  gainDb: -12,
                  ranges: speechRanges({ ...context, timeline }).slice(0, 1000),
                },
              ],
              meta: { origin: 'agent' },
            },
          },
        ]);
      }
    }
  }
  if (decision.actions.includes('reference')) {
    const reference = context.assets.find(
      (a) => a.id === context.referenceAssetId,
    );
    if (!reference)
      throw new Error('Select a reference asset for style analysis');
    extra.reference = referenceProfile(
      reference,
      context.scenes?.filter((s) => s.assetId === reference.id) ?? [],
    );
    warnings.push(
      'Reference pacing measured as soft guidance; unknown caption/music traits were not inferred',
    );
  }
  if (decision.actions.includes('highlights'))
    extra.highlights = highlights({ ...context, timeline }, decision.count);
  if (decision.actions.includes('shorts'))
    extra.shorts = makeShorts({ ...context, timeline }, decision.count);
  if (
    context.referenceAssetId &&
    timeline.clips.some((c) => c.assetId === context.referenceAssetId)
  )
    throw new Error('Reference assets cannot appear in output');
  return { ops, timeline, warnings, ...extra };
}
