import { emptyTimeline, type Asset, type Transcript } from '@cutline/schema';
import type { Context } from './planner';
const T = 705600000;
export function evaluationContext(): Context {
  const timeline = emptyTimeline('eval');
  timeline.tracks = [
    {
      id: 'video',
      kind: 'video',
      name: 'Video',
      order: 0,
      muted: false,
      locked: false,
      gainDb: 0,
    },
  ];
  timeline.clips = [
    {
      id: 'footage',
      trackId: 'video',
      assetId: 'source',
      startTicks: 0,
      inTicks: 0,
      outTicks: 10 * T,
      speed: 1,
      volumeDb: 0,
      fades: { inTicks: 0, outTicks: 0 },
      transform: { x: 0, y: 0, scale: 1, rotation: 0 },
      effects: [],
      meta: { origin: 'user' },
    },
  ];
  const words: Transcript['words'] = [];
  function phrase(text: string, start: number) {
    for (const [i, word] of text.split(' ').entries())
      words.push({
        text: word,
        startTicks: Math.round((start + i * 0.2) * T),
        endTicks: Math.round((start + (i + 1) * 0.2) * T),
      });
  }
  phrase('Welcome to this video.', 0);
  phrase('Um,', 1.1);
  phrase('Welcome to this video.', 3.5);
  phrase('Today we explain useful ideas.', 5);
  phrase('Thanks for watching.', 8);
  const asset: Asset = {
    id: 'source',
    projectId: 'eval',
    kind: 'video',
    storageKey: 'synthetic-fixture',
    durationTicks: 10 * T,
    hasAudio: true,
    status: 'ready',
    source: 'upload',
    checksum: 'fixture',
    meta: { name: 'Synthetic eval only' },
  };
  return {
    timeline,
    assets: [asset],
    transcripts: [
      {
        assetId: 'source',
        projectId: 'eval',
        provider: 'mock',
        language: 'en',
        words,
        note: 'Hand-built synthetic transcript for offline evaluation; not ASR output',
      },
    ],
    analyses: [
      { assetId: 'source', silences: [{ startTicks: 2 * T, endTicks: 3 * T }] },
    ],
  };
}
export const evalPrompts = [
  'Tighten the first 15 seconds',
  'Tighten the first 5 seconds',
  'Remove repeated takes',
  'Keep the best take',
  'Remove duplicate takes',
  'Remove silences',
  'Remove long pauses',
  'Remove filler words',
  'Remove um and uh',
  'Add captions',
  'Generate subtitles',
  'Tighten the opening and add captions',
  'Remove repeated takes and add captions',
  'Remove silences and filler words',
  'Make this into 5 seconds',
  'Make this into 6 seconds',
  'Tighten the first 15 seconds and remove repeated takes',
  'Remove repeated takes and generate subtitles',
];
