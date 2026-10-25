import {
  emptyTimeline,
  type Asset,
  type Clip,
  type Timeline,
  type Track,
} from '@cutline/schema';
export const F = 23_520_000;
export const track = (id = 'v'): Track => ({
  id,
  kind: 'video',
  name: id,
  order: 0,
  muted: false,
  locked: false,
  gainDb: 0,
});
export const clip = (
  id = 'c',
  start = 0,
  frames = 300,
  trackId = 'v',
): Clip => ({
  id,
  trackId,
  assetId: 'a',
  startTicks: start * F,
  inTicks: 0,
  outTicks: frames * F,
  speed: 1,
  volumeDb: 0,
  fades: { inTicks: 0, outTicks: 0 },
  transform: { x: 0, y: 0, scale: 1, rotation: 0 },
  effects: [],
  meta: { origin: 'user' },
});
export const asset: Asset = {
  id: 'a',
  projectId: 'p',
  kind: 'video',
  storageKey: 'original',
  durationTicks: 3000 * F,
  hasAudio: true,
  status: 'ready',
  source: 'upload',
  checksum: 'test',
  meta: {},
};
export function fixture(): Timeline {
  return { ...emptyTimeline('p'), tracks: [track()], clips: [clip()] };
}
