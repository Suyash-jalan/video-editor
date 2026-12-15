import { describe, expect, it } from 'vitest';
import { evaluationContext } from '../../../packages/agent/src/eval-fixtures';
import { changedDraftRange } from './draft-range';

const T = 705600000;
describe('changed draft render range', () => {
  it('adds a two-second margin around changed clips and clamps to the project bounds', () => {
    const base = evaluationContext().timeline,
      draft = structuredClone(base);
    draft.clips[0]!.inTicks = 3 * T;
    const range = changedDraftRange(base, draft, {
      added: [],
      removed: [],
      moved: [],
      trimmed: ['footage'],
      modified: ['footage'],
    });
    expect(range?.startTicks).toBe(0);
    expect(range?.endTicks).toBe(7 * T);
  });

  it('returns no subrange for a diff without timeline changes', () => {
    const timeline = evaluationContext().timeline;
    expect(
      changedDraftRange(timeline, timeline, {
        added: [],
        removed: [],
        moved: [],
        trimmed: [],
        modified: [],
      }),
    ).toBeUndefined();
  });
});
