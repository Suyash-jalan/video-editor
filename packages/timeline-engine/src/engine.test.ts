import { describe, expect, it } from 'vitest';
import { type Op, type Timeline } from '@cutline/schema';
import {
  apply,
  applyGroup,
  copy,
  diff,
  duration,
  validate,
  secondsToTicks,
  ticksToSeconds,
  ticksToFrame,
  frameTicks,
  snapToFrame,
  safeTick,
} from './index';
import { asset, clip, fixture, F, track } from './fixtures.test-helper';
const caption = {
  id: 'caption',
  startTicks: 0,
  endTicks: 30 * F,
  words: [{ text: 'Hello', startTicks: 0, endTicks: 30 * F }],
  style: 'clean' as const,
};
function reversible(t: Timeline, ops: Op[]) {
  const before = copy(t),
    result = applyGroup(t, ops, [asset]);
  expect(t).toEqual(before);
  expect(validate(result.timeline, [asset])).toEqual([]);
  expect(applyGroup(result.timeline, result.inverse, [asset]).timeline).toEqual(
    t,
  );
  return result.timeline;
}
describe('timeline operations', () => {
  it('adds/updates/removes tracks and their clips with exact ordering on undo', () => {
    reversible(fixture(), [
      { type: 'addTrack', track: track('v2') },
      {
        type: 'updateTrack',
        trackId: 'v2',
        props: { name: 'Second', gainDb: -3, muted: true },
      },
      { type: 'removeTrack', trackId: 'v' },
    ]);
  });
  it('inserts, moves across tracks, changes props and deletes clips atomically', () => {
    reversible(fixture(), [
      { type: 'addTrack', track: track('v2') },
      { type: 'insertClip', clip: clip('second', 400, 60) },
      { type: 'moveClip', clipId: 'second', trackId: 'v2', startTicks: 10 * F },
      {
        type: 'setClipProps',
        clipId: 'second',
        props: {
          speed: 2,
          volumeDb: -6,
          transform: { x: 1, y: 2, scale: 1.1, rotation: 10 },
          effects: [{ type: 'denoise', amount: 0.5 }],
        },
      },
      { type: 'deleteClip', clipId: 'c' },
    ]);
  });
  it('splits then joins source ranges and can undo both pieces exactly', () => {
    const t = fixture();
    t.clips[0]!.fades = { inTicks: F, outTicks: F };
    const next = reversible(t, [
      {
        type: 'splitClip',
        clipId: 'c',
        atTicks: 100 * F,
        rightClipId: 'right',
      },
    ]);
    expect(next.clips.map((c) => [c.inTicks, c.outTicks])).toEqual([
      [0, 100 * F],
      [100 * F, 300 * F],
    ]);
    const joined = applyGroup(
      next,
      [
        { type: 'deleteClip', clipId: 'right' },
        { type: 'trimClip', clipId: 'c', edge: 'end', toTicks: 300 * F },
        {
          type: 'setClipProps',
          clipId: 'c',
          props: { fades: { inTicks: F, outTicks: F } },
        },
      ],
      [asset],
    );
    expect(joined.timeline).toEqual(t);
  });
  it('trims each edge, preserves speed/source mapping and snaps commits', () => {
    const result = reversible(fixture(), [
      { type: 'trimClip', clipId: 'c', edge: 'start', toTicks: 20 * F + 1 },
      { type: 'trimClip', clipId: 'c', edge: 'end', toTicks: 200 * F + 1 },
    ]);
    expect(result.clips[0]).toMatchObject({
      startTicks: 20 * F,
      inTicks: 20 * F,
      outTicks: 200 * F,
    });
    expect(
      reversible(fixture(), [
        { type: 'moveClip', clipId: 'c', trackId: 'v', startTicks: F + 1 },
      ]).clips[0]!.startTicks,
    ).toBe(F);
  });
  it('handles captions, styles, marker operations and settings', () => {
    reversible(fixture(), [
      { type: 'addCaptionSegments', segments: [caption] },
      {
        type: 'updateCaptionSegment',
        id: 'caption',
        props: { words: [{ text: 'Hi', startTicks: 0, endTicks: 30 * F }] },
      },
      { type: 'setCaptionStyle', ids: ['caption'], style: 'bold' },
      {
        type: 'addMarker',
        marker: { id: 'm', timeTicks: 40 * F, label: 'Chapter' },
      },
      { type: 'removeMarker', id: 'm' },
      { type: 'setProjectSettings', settings: { width: 1080, height: 1920 } },
      { type: 'removeCaptionSegments', ids: ['caption'] },
    ]);
  });
  it('ripples all tracks, splits intersected clips, shifts captions/markers', () => {
    const t = fixture();
    t.tracks.push(track('b'));
    t.clips.push(
      clip('future', 400, 60),
      clip('middle', 50, 25, 'b'),
      clip('tail', 60, 100, 'b'),
    );
    // Use a separate track for each overlapping test clip.
    t.tracks.push(track('third'));
    t.clips[3]!.trackId = 'third';
    t.captions = [
      caption,
      {
        ...caption,
        id: 'later',
        startTicks: 400 * F,
        endTicks: 430 * F,
        words: [{ text: 'later', startTicks: 400 * F, endTicks: 430 * F }],
      },
    ];
    t.markers = [
      { id: 'early', timeTicks: 0, label: 'Early' },
      { id: 'cut', timeTicks: 60 * F, label: 'Removed' },
      { id: 'late', timeTicks: 400 * F, label: 'Late' },
    ];
    const result = reversible(t, [
      { type: 'rippleDelete', startTicks: 50 * F, endTicks: 100 * F },
    ]);
    expect(result.clips.find((c) => c.id === 'future')!.startTicks).toBe(
      350 * F,
    );
    expect(result.clips.some((c) => c.id === 'middle')).toBe(false);
    expect(result.clips.find((c) => c.id === 'tail')).toMatchObject({
      startTicks: 50 * F,
      inTicks: 40 * F,
    });
    expect(result.markers.map((m) => m.id)).toEqual(['early', 'late']);
    expect(result.captions[1]!.startTicks).toBe(350 * F);
  });
  it('ripple removes covered words and shifts only the selected track when scoped', () => {
    const t = fixture();
    t.tracks.push(track('other'));
    t.clips.push(clip('otherClip', 400, 50, 'other'));
    t.captions = [caption];
    t.markers = [{ id: 'm', timeTicks: 80 * F, label: 'm' }];
    const scoped = reversible(t, [
      { type: 'rippleDelete', trackId: 'v', startTicks: 0, endTicks: 30 * F },
    ]);
    expect(scoped.captions).toEqual(t.captions);
    expect(scoped.clips.find((c) => c.id === 'otherClip')!.startTicks).toBe(
      400 * F,
    );
    const global = reversible(t, [
      { type: 'rippleDelete', startTicks: 0, endTicks: 30 * F },
    ]);
    expect(global.captions).toEqual([]);
  });
  it('computes a useful diff', () => {
    const t = fixture(),
      n = applyGroup(t, [
        { type: 'trimClip', clipId: 'c', edge: 'start', toTicks: 10 * F },
        { type: 'insertClip', clip: clip('n', 400, 10) },
        { type: 'addCaptionSegments', segments: [caption] },
      ]).timeline;
    expect(diff(t, n)).toMatchObject({
      added: ['n'],
      moved: ['c'],
      trimmed: ['c'],
      modified: ['c'],
      durationDeltaTicks: 110 * F,
      captionsAdded: 1,
    });
    expect(diff(n, t).removed).toEqual(['n']);
    expect(duration({ ...t, clips: [] })).toBe(0);
  });
  it('rejects bad operations without touching the input', () => {
    const cases: Op[] = [
      { type: 'addTrack', track: track() },
      { type: 'insertClip', clip: clip() },
      { type: 'deleteClip', clipId: 'missing' },
      { type: 'moveClip', clipId: 'c', trackId: 'missing', startTicks: 0 },
      { type: 'splitClip', clipId: 'c', atTicks: 0, rightClipId: 'r' },
      { type: 'splitClip', clipId: 'c', atTicks: 300 * F, rightClipId: 'r' },
      { type: 'splitClip', clipId: 'c', atTicks: F, rightClipId: 'c' },
      { type: 'rippleDelete', startTicks: 0, endTicks: 0 },
      { type: 'rippleDelete', trackId: 'missing', startTicks: 0, endTicks: F },
      { type: 'trimClip', clipId: 'c', edge: 'end', toTicks: 0 },
      { type: 'removeMarker', id: 'missing' },
      { type: 'removeCaptionSegments', ids: ['missing'] },
      { type: 'restoreState', state: { ...fixture(), projectId: 'other' } },
    ];
    for (const op of cases) {
      const t = fixture(),
        before = copy(t);
      expect(() => apply(t, op, [asset])).toThrow();
      expect(t).toEqual(before);
    }
    expect(() =>
      applyGroup(
        fixture(),
        [
          { type: 'addTrack', track: track('new') },
          { type: 'insertClip', clip: clip('overlap') },
        ],
        [asset],
      ),
    ).toThrow();
  });
  it('protects locked tracks and protected clips including ripple', () => {
    const t = fixture();
    t.tracks[0]!.locked = true;
    for (const op of [
      { type: 'deleteClip', clipId: 'c' },
      { type: 'removeTrack', trackId: 'v' },
      { type: 'rippleDelete', startTicks: 0, endTicks: F },
      { type: 'setProjectSettings', settings: { width: 720 } },
    ] satisfies Op[])
      expect(() => apply(t, op)).toThrow();
    t.tracks[0]!.locked = false;
    t.clips[0]!.meta.protected = true;
    expect(() => apply(t, { type: 'deleteClip', clipId: 'c' })).toThrow();
    expect(() => apply(t, { type: 'removeTrack', trackId: 'v' })).toThrow();
  });
});
describe('time and invariants', () => {
  it('represents standard frame rates and safe tick conversions', () => {
    expect(secondsToTicks(1)).toBe(705600000);
    expect(ticksToSeconds(705600000)).toBe(1);
    for (const fps of [
      { numerator: 30, denominator: 1 },
      { numerator: 24000, denominator: 1001 },
      { numerator: 30000, denominator: 1001 },
    ]) {
      expect(Number.isInteger(frameTicks(fps))).toBe(true);
      expect(ticksToFrame(frameTicks(fps) * 10, fps)).toBe(10);
      expect(snapToFrame(0, fps)).toBe(0);
    }
    for (const value of [-1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 0.1])
      expect(() => safeTick(value)).toThrow();
  });
  it('validates missing references, ranges, alignment, overlaps, fades and asset kinds', () => {
    const t = fixture();
    t.clips.push({
      ...clip('bad'),
      trackId: 'missing',
      inTicks: 1,
      outTicks: 0,
      fades: { inTicks: 100 * F, outTicks: 100 * F },
    });
    expect(validate(t, []).map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'missing_track',
        'range',
        'frame_alignment',
        'missing_asset',
        'duration',
        'fades',
      ]),
    );
    expect(
      validate(fixture(), [
        { ...asset, projectId: 'other', durationTicks: F, kind: 'audio' },
      ]).map((i) => i.code),
    ).toEqual(
      expect.arrayContaining(['asset_owner', 'asset_range', 'asset_kind']),
    );
    expect(
      validate({ ...fixture(), clips: [clip(), clip('overlap')] }).map(
        (i) => i.code,
      ),
    ).toContain('overlap');
    expect(
      validate({ ...fixture(), tracks: [track(), track()] }).map((i) => i.code),
    ).toContain('duplicate');
    expect(
      validate({ ...fixture(), version: -1 }).map((i) => i.code),
    ).toContain('schema');
    expect(
      validate({
        ...fixture(),
        settings: {
          ...fixture().settings,
          fps: { numerator: 29, denominator: 1 },
        },
      }).map((i) => i.code),
    ).toContain('fps');
    const over = fixture();
    over.clips[0]!.startTicks = Math.floor(Number.MAX_SAFE_INTEGER / F) * F;
    expect(validate(over).map((i) => i.code)).toContain('overflow');
  });
  it('validates caption and word ranges', () => {
    const t = fixture();
    t.captions = [{ ...caption, endTicks: 0 }, caption];
    expect(validate(t).map((i) => i.code)).toEqual(
      expect.arrayContaining(['duplicate', 'caption_range', 'word_range']),
    );
    t.captions = [caption, { ...caption, id: 'second' }];
    expect(validate(t).map((i) => i.code)).toContain('caption_overlap');
  });
});
