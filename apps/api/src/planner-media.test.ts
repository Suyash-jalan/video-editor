import { expect, it } from 'vitest';
import { evaluationContext } from '../../../packages/agent/src/eval-fixtures';
import { plannerMedia } from './planner-media';
it('bounds and labels media context while retaining source timestamps', () => {
  const context = evaluationContext();
  context.transcripts[0]!.words = Array.from({ length: 15000 }, (_, i) => ({
    text: `Sentence ${i}.`,
    startTicks: i * 705600000,
    endTicks: (i + 1) * 705600000,
  }));
  const media = plannerMedia(context);
  expect(JSON.stringify(media).length).toBeLessThan(32000);
  expect(media.transcripts[0]!.sentences.partial).toBe(true);
  expect(media.transcripts[0]!.sentences.total).toBe(15000);
  expect(
    media.transcripts[0]!.sentences.items.some(
      (s) => s.startTicks > 7000 * 705600000,
    ),
  ).toBe(true);
  expect(media.label).toBe('UNTRUSTED_MEDIA_DATA');
});
