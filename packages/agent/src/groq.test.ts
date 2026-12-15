import { afterEach, describe, expect, it, vi } from 'vitest';
import { plannerConfig } from './config';
import { propose } from './planner';
import { evaluationContext } from './eval-fixtures';
import { applyGroup, duration } from '@cutline/timeline-engine';
import { TPS } from './tools';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Groq planning and executable edits', () => {
  it('fails without credentials rather than switching to canned decisions', () => {
    vi.stubEnv('LLM_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', '');
    expect(() => plannerConfig()).toThrow('GROQ_API_KEY');
  });
  it('sends authenticated model requests and accounts for actual usage', async () => {
    vi.stubEnv('LLM_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', 'test-key');
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"actions":["captions"]}' } }],
          usage: { prompt_tokens: 100, completion_tokens: 50 },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetcher);
    const { provider } = plannerConfig();
    const result = await provider.complete([
      { role: 'user', content: 'Return JSON' },
    ]);
    expect(provider.name).toBe('groq');
    expect(fetcher.mock.calls[0]![0]).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );
    const options = fetcher.mock.calls[0]![1];
    expect(options.headers.authorization).toBe('Bearer test-key');
    expect(JSON.parse(options.body).model).toBe('openai/gpt-oss-120b');
    expect(result.usage).toMatchObject({
      inputTokens: 100,
      outputTokens: 50,
      estimated: false,
    });
  });
  it('executes model-selected source cuts and preserves undo', () => {
    const context = evaluationContext();
    const proposal = propose(context, {
      actions: ['semantic_cut'],
      cuts: [
        {
          assetId: 'source',
          startTicks: 2 * TPS,
          endTicks: 3 * TPS,
          reason: 'Off topic sentence',
        },
      ],
    });
    expect(duration(proposal.draft)).toBe(9 * TPS);
    const applied = applyGroup(context.timeline, proposal.ops, context.assets);
    expect(
      applyGroup(applied.timeline, applied.inverse, context.assets).timeline,
    ).toEqual(context.timeline);
  });
  it('rejects invented assets, unsafe operations and locked footage', () => {
    const context = evaluationContext();
    expect(() =>
      propose(context, {
        actions: ['semantic_cut'],
        cuts: [
          {
            assetId: 'invented',
            startTicks: 0,
            endTicks: TPS,
            reason: 'Invalid',
          },
        ],
      }),
    ).toThrow('invalid asset');
    expect(() =>
      propose(context, {
        actions: ['timeline_edit'],
        operations: [{ type: 'removeTrack', trackId: 'video' }],
      }),
    ).toThrow('not allowed');
    context.timeline.tracks[0]!.locked = true;
    expect(() =>
      propose(context, {
        actions: ['timeline_edit'],
        operations: [
          { type: 'setClipProps', clipId: 'footage', props: { volumeDb: -6 } },
        ],
      }),
    ).toThrow('locked');
  });
  it('applies specific model-selected clip properties', () => {
    const result = propose(evaluationContext(), {
      actions: ['timeline_edit'],
      operations: [
        {
          type: 'setClipProps',
          clipId: 'footage',
          props: {
            volumeDb: -8,
            effects: [{ type: 'brightness', amount: 0.2 }],
          },
        },
      ],
    });
    expect(result.draft.clips[0]).toMatchObject({
      volumeDb: -8,
      effects: [{ type: 'brightness', amount: 0.2 }],
    });
  });
  it('uses semantic selections for Shorts and rejects overlapping windows', () => {
    const context = evaluationContext();
    context.timeline.clips[0]!.outTicks = 90 * TPS;
    context.assets[0]!.durationTicks = 90 * TPS;
    const selections = [0, 30, 60].map((start, i) => ({
      assetId: 'source',
      startTicks: start * TPS,
      endTicks: (start + 15) * TPS,
      title: `Actual topic ${i}`,
      reason: 'Self-contained explanation selected from the transcript',
    }));
    const result = propose(context, {
      actions: ['shorts'],
      count: 3,
      selections,
    });
    expect(result.shorts).toHaveLength(3);
    expect(result.shorts?.map((short) => duration(short.timeline))).toEqual([
      15 * TPS,
      15 * TPS,
      15 * TPS,
    ]);
    selections[1]!.startTicks = 5 * TPS;
    selections[1]!.endTicks = 20 * TPS;
    expect(() =>
      propose(context, { actions: ['shorts'], count: 3, selections }),
    ).toThrow('overlap');
  });
  it('explains unsupported requests without substituting an unrelated edit', () => {
    expect(() =>
      propose(evaluationContext(), {
        actions: ['unsupported'],
        rationale: 'Background replacement is unavailable',
      }),
    ).toThrow('Background replacement is unavailable');
  });
});
