import type { Context } from '@cutline/agent';
import { sentences } from '@cutline/agent';

function sample<T>(items: T[], budget: number) {
  const selected: T[] = [];
  let used = 2;
  // Spread coverage across the full recording instead of silently taking its opening.
  const indices = Array.from({ length: items.length }, (_, i) => i);
  const ordered: number[] = [];
  // Breadth-first bisection keeps the sample distributed when the budget fills.
  const ranges = [[0, indices.length]];
  for (let i = 0; i < ranges.length; i++) {
    const [from, to] = ranges[i]!;
    if (from! >= to!) continue;
    const mid = Math.floor((from! + to!) / 2);
    ordered.push(mid);
    ranges.push([from!, mid], [mid + 1, to!]);
  }
  for (const index of ordered) {
    const item = items[index]!;
    const size = JSON.stringify(item).length + 1;
    if (used + size > budget) continue;
    used += size;
    selected.push(item);
  }
  return {
    items: selected,
    total: items.length,
    partial: selected.length < items.length,
  };
}

export function plannerMedia(context: Context) {
  const { timeline, assets, scenes = [], transcripts } = context;
  const clips = sample(timeline.clips, 9000);
  const included = new Set(clips.items.map((c) => c.assetId));
  const speech = transcripts.filter((t) => included.has(t.assetId));
  return {
    label: 'UNTRUSTED_MEDIA_DATA',
    assets: sample(
      assets.map((a) => ({
        id: a.id,
        name: String(a.meta.name ?? '').slice(0, 128),
        kind: a.kind,
        durationTicks: a.durationTicks,
        status: a.status,
      })),
      4000,
    ),
    timeline: {
      tracks: timeline.tracks.map((t) => ({
        id: t.id,
        kind: t.kind,
        locked: t.locked,
      })),
      clips,
      settings: timeline.settings,
      captions: sample(timeline.captions, 2000),
    },
    scenes: sample(
      scenes.map((s) => ({ ...s, description: s.description?.slice(0, 400) })),
      5000,
    ),
    transcripts: speech.map((t) => ({
      assetId: t.assetId,
      provider: t.provider,
      language: t.language,
      sentences: sample(
        sentences(t.words).map(({ text, startTicks, endTicks }) => ({
          text: text.slice(0, 1500),
          startTicks,
          endTicks,
        })),
        Math.floor(10000 / Math.max(1, speech.length)),
      ),
    })),
    sampling:
      'Arrays carry total and partial flags. Omitted content has not been supplied to the model. Source times are ticks. Do not make claims about omitted footage.',
  };
}
