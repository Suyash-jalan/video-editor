import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { type Op } from '@cutline/schema';
import { apply, applyGroup, duration, validate } from './index';
import { asset, fixture, F, track } from './fixtures.test-helper';
describe('property tests', () => {
  it('random edit sequences preserve invariants; undo of every prefix restores state', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.integer({ min: 0, max: 5 }),
            fc.integer({ min: 1, max: 200 }),
          ),
          { minLength: 1, maxLength: 50 },
        ),
        (actions) => {
          const original = fixture();
          let t = original;
          const inverses: Op[][] = [];
          for (const [kind, value] of actions) {
            const op: Op =
              kind === 0
                ? {
                    type: 'setClipProps',
                    clipId: 'c',
                    props: { volumeDb: -(value % 60) },
                  }
                : kind === 1
                  ? {
                      type: 'moveClip',
                      clipId: 'c',
                      trackId: 'v',
                      startTicks: value * F,
                    }
                  : kind === 2
                    ? {
                        type: 'updateTrack',
                        trackId: 'v',
                        props: { muted: value % 2 === 0 },
                      }
                    : kind === 3
                      ? {
                          type: 'setProjectSettings',
                          settings: { width: 1000 + value * 2 },
                        }
                      : kind === 4
                        ? {
                            type: 'addMarker',
                            marker: {
                              id: `m${inverses.length}`,
                              timeTicks: value * F,
                              label: 'marker',
                            },
                          }
                        : {
                            type: 'trimClip',
                            clipId: 'c',
                            edge: 'end',
                            toTicks: t.clips[0]!.startTicks + value * F,
                          };
            const result = apply(t, op, [asset]);
            inverses.push(result.inverse);
            t = result.timeline;
            expect(validate(t, [asset])).toEqual([]);
            let undone = t;
            for (const inv of [...inverses].reverse())
              undone = applyGroup(undone, inv, [asset]).timeline;
            expect(undone).toEqual(original);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
  it('independent track property changes commute', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (a, b) => {
        const t = fixture();
        t.tracks.push(track('b'));
        const ops: Op[] = [
          { type: 'updateTrack', trackId: 'v', props: { muted: a } },
          { type: 'updateTrack', trackId: 'b', props: { muted: b } },
        ];
        expect(applyGroup(t, ops).timeline).toEqual(
          applyGroup(t, [...ops].reverse()).timeline,
        );
      }),
    );
  });
  it('random interior ripple ranges remove exactly their duration', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 290 }),
        fc.integer({ min: 1, max: 9 }),
        (start, len) => {
          const t = fixture(),
            result = apply(
              t,
              {
                type: 'rippleDelete',
                startTicks: start * F,
                endTicks: (start + len) * F,
              },
              [asset],
            );
          expect(duration(result.timeline)).toBe((300 - len) * F);
          expect(
            applyGroup(result.timeline, result.inverse, [asset]).timeline,
          ).toEqual(t);
        },
      ),
      { numRuns: 100 },
    );
  });
});
