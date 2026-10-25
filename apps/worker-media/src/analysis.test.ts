import { describe, expect, it } from 'vitest';
import {
  localEmbedding,
  silenceRanges,
  summaries,
  ticks,
  transcribe,
  TPS,
} from './analysis';
describe('deterministic analysis', () => {
  it('extracts only closed silence intervals and keeps integer ticks', () => {
    expect(
      silenceRanges('silence_start: 1.2\nsilence_end: 2.3\nsilence_start: 9'),
    ).toEqual([{ startTicks: ticks(1.2), endTicks: ticks(2.3) }]);
  });
  it('provides deterministic normalized local hash vectors without claiming semantic models', () => {
    const a = localEmbedding('Clear useful story');
    expect(a).toEqual(localEmbedding('Clear useful story'));
    expect(a).toHaveLength(128);
    expect(a.reduce((sum, v) => sum + v * v, 0)).toBeCloseTo(1);
    expect(localEmbedding('')).toEqual(Array(128).fill(0));
  });
  it('makes bounded hierarchical extractive summaries', () => {
    expect(summaries([]).global).toBe('');
    const words = Array.from({ length: 20 }, (_, i) => ({
      text: `Sentence ${i}`,
      startTicks: i * 130 * TPS,
      endTicks: (i * 130 + 1) * TPS,
    }));
    const result = summaries(words);
    expect(result.chunks).toHaveLength(20);
    expect(result.sections).toHaveLength(3);
    expect(result.global.length).toBeLessThanOrEqual(4000);
  });
  it('clearly labels mock transcription and rejects unknown providers', async () => {
    const old = process.env.ASR_PROVIDER;
    try {
      process.env.ASR_PROVIDER = 'mock';
      expect((await transcribe('unused', 'a', 'p')).words).toEqual([]);
      process.env.ASR_PROVIDER = 'unknown';
      await expect(transcribe('unused', 'a', 'p')).rejects.toThrow(
        'Unsupported',
      );
    } finally {
      if (old === undefined) delete process.env.ASR_PROVIDER;
      else process.env.ASR_PROVIDER = old;
    }
  });
});
