import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { transcriptSchema, type Transcript } from '@cutline/schema';
import { ffmpeg } from './process';
import { providerHttpFailure, withProviderReliability } from '@cutline/agent';

const responseSchema = z.object({
  language: z.string(),
  words: z.array(
    z.object({
      word: z.string(),
      start: z.number().nonnegative(),
      end: z.number().nonnegative(),
    }),
  ),
});

export async function groqTranscribe(
  path: string,
  assetId: string,
  projectId: string,
): Promise<Transcript> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('Set GROQ_API_KEY for Groq speech transcription');
  const directory = await mkdtemp(join(tmpdir(), 'cutline-asr-'));
  try {
    // Five-minute PCM chunks stay below Groq's upload limit, even on long recordings.
    await ffmpeg([
      '-i',
      path,
      '-vn',
      '-ar',
      '16000',
      '-ac',
      '1',
      '-af',
      'asetnsamples=n=1600:p=0',
      '-c:a',
      'pcm_s16le',
      '-f',
      'segment',
      '-segment_time',
      '300',
      '-reset_timestamps',
      '1',
      join(directory, '%06d.wav'),
    ]);
    const files = (await readdir(directory))
      .filter((f) => f.endsWith('.wav'))
      .sort();
    const words: Transcript['words'] = [];
    let language = 'und';
    for (const [index, file] of files.entries()) {
      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array(await readFile(join(directory, file)))], {
          type: 'audio/wav',
        }),
        file,
      );
      form.append(
        'model',
        process.env.GROQ_ASR_MODEL || 'whisper-large-v3-turbo',
      );
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      form.append('temperature', '0');
      const responseText = await withProviderReliability(
        'groq',
        async () => {
          const response = await fetch(
            'https://api.groq.com/openai/v1/audio/transcriptions',
            {
              method: 'POST',
              headers: { authorization: `Bearer ${key}` },
              body: form,
              signal: AbortSignal.timeout(120000),
            },
          );
          providerHttpFailure(response, 'Groq speech provider');
          return response.text();
        },
        { projectId },
      );
      const data = responseSchema.parse(JSON.parse(responseText));
      language = data.language;
      for (const word of data.words) {
        if (word.end < word.start)
          throw new Error('Groq returned reversed word timestamps');
        words.push({
          text: word.word,
          startTicks: Math.round((index * 300 + word.start) * 705600000),
          endTicks: Math.round((index * 300 + word.end) * 705600000),
        });
      }
    }
    return transcriptSchema.parse({
      assetId,
      projectId,
      provider: 'groq',
      language,
      words,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
