import { z } from 'zod';
import { identifier, tick, wordSchema } from './timeline';
export const ingestStages = [
  'probe',
  'proxy',
  'audio',
  'waveform',
  'transcript',
  'diarization',
  'scenes',
  'vision',
  'silences',
  'embeddings',
  'summaries',
] as const;
export type IngestStage = (typeof ingestStages)[number];
export const uploadInitSchema = z
  .object({
    name: z.string().min(1).max(512),
    size: z
      .number()
      .int()
      .positive()
      .max(20 * 1024 ** 3),
    contentType: z.string().max(128),
  })
  .strict();
export const partRequestSchema = z
  .object({ checksum: z.string().regex(/^[A-Za-z0-9+/]{43}=$/) })
  .strict();
export const stageSchema = z.object({
  status: z.enum(['pending', 'running', 'done', 'failed']),
  elapsedMs: z.number().nonnegative().optional(),
  error: z.string().optional(),
});
export const transcriptSchema = z.object({
  assetId: identifier,
  projectId: identifier,
  provider: z.enum(['mock', 'faster-whisper']),
  words: z.array(wordSchema),
  language: z.string(),
  note: z.string().optional(),
});
export type Transcript = z.infer<typeof transcriptSchema>;
export const sceneSchema = z.object({
  id: identifier,
  assetId: identifier,
  projectId: identifier,
  startTicks: tick,
  endTicks: tick,
  thumbnailKey: z.string(),
  description: z.string().max(4096),
  provider: z.enum(['mock', 'local']),
});
export const eventSchema = z.object({
  projectId: identifier,
  type: z.enum([
    'upload.progress',
    'ingest.stage',
    'ingest.done',
    'ops.committed',
    'agent.event',
    'render.progress',
    'render.done',
    'render.failed',
    'snapshot',
  ]),
  payload: z.record(z.string(), z.unknown()),
});
export type ProjectEvent = z.infer<typeof eventSchema>;
