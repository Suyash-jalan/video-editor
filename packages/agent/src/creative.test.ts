import { describe, expect, it } from 'vitest';
import { decisionSchema } from '@cutline/schema';
import { validate } from '@cutline/timeline-engine';
import { evaluationContext } from './eval-fixtures';
import { creative, makeShorts, highlights, referenceProfile } from './creative';
const T = 705600000;
function longContext() {
  const c = evaluationContext();
  c.assets[0]!.durationTicks = 90 * T;
  c.assets[0]!.width = 1920;
  c.assets[0]!.height = 1080;
  c.timeline.clips[0]!.outTicks = 90 * T;
  return c;
}
describe('creative proposals', () => {
  it('creates three disjoint portrait drafts with real source bounds', () => {
    const c = longContext(),
      windows = highlights(c),
      shorts = makeShorts(c);
    expect(shorts).toHaveLength(3);
    expect(c.timeline.settings.width).toBe(1920);
    for (let i = 0; i < 3; i++) {
      const short = shorts[i]!;
      expect(validate(short.timeline, c.assets)).toEqual([]);
      expect(short.timeline.settings).toMatchObject({
        width: 1080,
        height: 1920,
      });
      expect(short.timeline.clips[0]!.transform.crop).toMatchObject({
        width: 606,
        height: 1080,
      });
      if (i)
        expect(windows[i]!.startTicks).toBeGreaterThanOrEqual(
          windows[i - 1]!.endTicks,
        );
    }
  });
  it('rejects insufficient or protected footage', () => {
    expect(() => makeShorts(evaluationContext())).toThrow('45 seconds');
    const c = longContext();
    c.timeline.clips[0]!.meta.protected = true;
    expect(() => makeShorts(c)).toThrow('protected');
  });
  it('requires real licensed assets and ducks music over speech', () => {
    const c = longContext(),
      decision = decisionSchema.parse({
        actions: ['broll', 'music', 'audio_cleanup'],
      });
    expect(creative(c, decision).warnings).toHaveLength(2);
    c.assets.push({
      ...c.assets[0]!,
      id: 'stock',
      license: { name: 'CC0' },
      meta: { name: 'Useful ideas' },
      hasAudio: false,
    });
    c.assets.push({
      ...c.assets[0]!,
      id: 'music',
      kind: 'music',
      license: { name: 'CC0' },
    });
    const result = creative(c, decision);
    expect(validate(result.timeline, c.assets)).toEqual([]);
    expect(
      result.timeline.clips.find((clip) => clip.assetId === 'music')!
        .effects[0],
    ).toMatchObject({ type: 'duck', gainDb: -12 });
    expect(
      result.timeline.clips.find((clip) => clip.assetId === 'stock')!.volumeDb,
    ).toBe(-96);
    expect(result.ops.some((op) => op.type === 'setClipProps')).toBe(true);
  });
  it('measures reference cuts without inventing style traits', () => {
    const c = longContext(),
      profile = referenceProfile(c.assets[0]!, [
        { startTicks: 0, endTicks: 10 * T },
        { startTicks: 10 * T, endTicks: 30 * T },
      ]);
    expect(profile.averageShotSec).toBe(15);
    expect(profile.captionTraits).toBeNull();
    expect(() =>
      creative(c, decisionSchema.parse({ actions: ['reference'] })),
    ).toThrow('Select a reference');
  });
});
