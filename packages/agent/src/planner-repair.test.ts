import { describe, expect, it } from 'vitest';
import { decisionSchema } from '@cutline/schema';
import { clampDecisionRanges, propose } from './planner';
import { evaluationContext } from './eval-fixtures';

describe('planner range repair', () => {
  it('clamps a small source-range overrun and reports the correction', () => {
    const context = evaluationContext(),
      decision = decisionSchema.parse({
        actions: ['semantic_cut'],
        cuts: [
          {
            assetId: 'source',
            startTicks: 1,
            endTicks: 10 * 705600000 + 1,
            reason: 'Bad end',
          },
        ],
      }),
      logs: string[] = [],
      repaired = clampDecisionRanges(context, decision, (message) =>
        logs.push(message),
      );
    expect(repaired.cuts?.[0]?.endTicks).toBe(10 * 705600000);
    expect(logs).toHaveLength(1);
  });

  it('leaves large overruns intact for semantic validation to reject', () => {
    const decision = decisionSchema.parse({
      actions: ['semantic_cut'],
      cuts: [
        {
          assetId: 'source',
          startTicks: 0,
          endTicks: 11 * 705600000,
          reason: 'Too long',
        },
      ],
    });
    const repaired = clampDecisionRanges(evaluationContext(), decision);
    expect(repaired.cuts?.[0]?.endTicks).toBe(11 * 705600000);
  });

  it('rejects unknown planner decision fields at the schema boundary', () => {
    expect(() =>
      decisionSchema.parse({ actions: ['captions'], caption: 'extra' }),
    ).toThrow();
  });

  it('rejects caption planning without transcript words even when vision is unavailable', () => {
    const context = evaluationContext();
    context.transcripts = [];
    expect(() => propose(context, { actions: ['captions'] })).toThrow(
      'completed timestamped transcript',
    );
  });
});
