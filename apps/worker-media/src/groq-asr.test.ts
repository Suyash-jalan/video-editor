import { afterEach, expect, it, vi } from 'vitest';
import { writeFile } from 'node:fs/promises';
import { groqTranscribe } from './groq-asr';
vi.mock('./process', () => ({
  ffmpeg: vi.fn(async (args: string[]) => {
    const pattern = args.at(-1)!;
    await writeFile(pattern.replace('%06d', '000000'), 'test-audio');
    await writeFile(pattern.replace('%06d', '000001'), 'test-audio');
  }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it('uploads chunks and offsets real word timestamps into the source clock', async () => {
  vi.stubEnv('GROQ_API_KEY', 'test-key');
  const fetcher = vi.fn().mockImplementation(async (_url, options) => {
    expect(options.body.get('response_format')).toBe('verbose_json');
    expect(options.body.get('timestamp_granularities[]')).toBe('word');
    return new Response(
      JSON.stringify({
        language: 'english',
        words: [{ word: 'Hello', start: 1, end: 2 }],
      }),
    );
  });
  vi.stubGlobal('fetch', fetcher);
  const transcript = await groqTranscribe('input.wav', 'a', 'p');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(transcript.provider).toBe('groq');
  expect(transcript.words.map((w) => w.startTicks)).toEqual([
    705600000,
    301 * 705600000,
  ]);
});
it('requires credentials before touching media', async () => {
  vi.stubEnv('GROQ_API_KEY', '');
  await expect(groqTranscribe('input.wav', 'a', 'p')).rejects.toThrow(
    'GROQ_API_KEY',
  );
});
