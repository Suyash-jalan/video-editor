import { createHash } from 'node:crypto';
import { wordSchema, type Transcript } from '@cutline/schema';
import { z } from 'zod';
import { run } from './process';
import { fileURLToPath } from 'node:url';
export const TPS = 705600000;
export const ticks = (seconds: number) =>
  Math.max(0, Math.round(seconds * TPS));
export function localEmbedding(text: string): number[] {
  const result = Array.from({ length: 128 }, () => 0);
  for (const token of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const hash = createHash('sha256').update(token).digest();
    result[hash[0]! % 128]! += hash[1]! % 2 ? 1 : -1;
  }
  const length = Math.sqrt(result.reduce((sum, v) => sum + v * v, 0)) || 1;
  return result.map((v) => v / length);
}
export function silenceRanges(stderr: string) {
  const result: { startTicks: number; endTicks: number }[] = [];
  let start: number | undefined;
  for (const match of stderr.matchAll(/silence_(start|end):\s*([\d.]+)/g)) {
    if (match[1] === 'start') start = Number(match[2]);
    else if (start !== undefined) {
      result.push({
        startTicks: ticks(start),
        endTicks: ticks(Number(match[2])),
      });
      start = undefined;
    }
  }
  return result;
}
export function summaries(words: Transcript['words']) {
  const chunks: { startTicks: number; endTicks: number; text: string }[] = [];
  for (const word of words) {
    let chunk = chunks[chunks.length - 1];
    if (!chunk || word.startTicks - chunk.startTicks >= 120 * TPS) {
      chunk = {
        startTicks: word.startTicks,
        endTicks: word.endTicks,
        text: '',
      };
      chunks.push(chunk);
    }
    chunk.endTicks = word.endTicks;
    chunk.text = (chunk.text + ' ' + word.text).trim();
  }
  const sections = [];
  for (let i = 0; i < chunks.length; i += 8)
    sections.push({
      startTicks: chunks[i]!.startTicks,
      endTicks: chunks[Math.min(i + 7, chunks.length - 1)]!.endTicks,
      text: chunks
        .slice(i, i + 8)
        .map((c) => c.text.slice(0, 500))
        .join(' ')
        .slice(0, 2000),
    });
  return {
    provider: 'extractive-local',
    chunks,
    sections,
    global: sections
      .map((s) => s.text.slice(0, 400))
      .join(' ')
      .slice(0, 4000),
  };
}
export async function transcribe(
  path: string,
  assetId: string,
  projectId: string,
): Promise<Transcript> {
  if ((process.env.ASR_PROVIDER ?? 'groq') === 'mock')
    return {
      assetId,
      projectId,
      provider: 'mock',
      words: [],
      language: 'und',
      note: 'Mock provider: no speech recognition was performed. Select faster-whisper for actual word timestamps.',
    };
  if ((process.env.ASR_PROVIDER ?? 'groq') === 'groq') {
    const { groqTranscribe } = await import('./groq-asr');
    return groqTranscribe(path, assetId, projectId);
  }
  if (process.env.ASR_PROVIDER !== 'faster-whisper')
    throw new Error('Unsupported ASR_PROVIDER');
  const output = await run(process.env.PYTHON_PATH ?? 'python', [
    fileURLToPath(new URL('../../worker-ml/transcribe.py', import.meta.url)),
    path,
    '--model',
    process.env.ASR_MODEL ?? 'tiny',
  ]);
  const data = z
    .object({ language: z.string(), words: z.array(wordSchema) })
    .parse(JSON.parse(output.stdout.toString()));
  return { ...data, assetId, projectId, provider: 'faster-whisper' };
}
