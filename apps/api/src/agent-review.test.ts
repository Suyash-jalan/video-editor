import { describe, expect, it } from 'vitest';
import { applyGroup } from '@cutline/timeline-engine';
import { evaluationContext } from '../../../packages/agent/src/eval-fixtures';
import { reviewOperations } from './agent-review';

const T = 705600000;
describe('operation-level draft review', () => {
  it('also rejects later operations that depend on a rejected split', () => {
    const context = evaluationContext(),
      ops = [
        {
          type: 'splitClip' as const,
          clipId: 'footage',
          atTicks: 5 * T,
          rightClipId: 'right-half',
        },
        {
          type: 'moveClip' as const,
          clipId: 'right-half',
          trackId: 'video',
          startTicks: 6 * T,
        },
      ],
      result = reviewOperations(context.timeline, ops, context.assets, [0]);
    expect(result.ops).toEqual([]);
    expect(result.rejectedOperationIndexes).toEqual([0, 1]);
    expect(result.dependencyRejectedIndexes).toEqual([1]);
    expect(result.draft.clips).toEqual(context.timeline.clips);
  });

  it('retains independent operations and can commit the resulting single group', () => {
    const context = evaluationContext(),
      ops = [
        {
          type: 'setClipProps' as const,
          clipId: 'footage',
          props: { speed: 2 },
        },
        {
          type: 'addMarker' as const,
          marker: { id: 'marker-1', timeTicks: T, label: 'Intro' },
        },
      ],
      result = reviewOperations(context.timeline, ops, context.assets, [0]);
    expect(result.ops).toHaveLength(1);
    expect(result.draft.markers).toHaveLength(1);
    expect(() =>
      applyGroup(context.timeline, result.ops, context.assets),
    ).not.toThrow();
  });
});
