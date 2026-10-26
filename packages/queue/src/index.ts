import { Queue, FlowProducer } from 'bullmq';
import { traceCarrier } from '@cutline/observability';
export const traced = <T extends object>(data: T) => ({
  ...data,
  traceContext: traceCarrier(),
});
export interface RenderJob {
  traceContext?: Record<string, string>;
  renderId: string;
  kind: 'segment' | 'audio' | 'finalize';
  index?: number;
}
export function renderQueue() {
  return new Queue<RenderJob>('cutline-render', {
    prefix: process.env.QUEUE_PREFIX ?? 'cutline',
    connection: redisConnection(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 1000 },
    },
  });
}
export function renderFlow() {
  return new FlowProducer({
    prefix: process.env.QUEUE_PREFIX ?? 'cutline',
    connection: redisConnection(),
  });
}
import { Redis } from 'ioredis';
import {
  eventSchema,
  type ProjectEvent,
  type IngestStage,
} from '@cutline/schema';
export interface IngestJob {
  traceContext?: Record<string, string>;
  assetId: string;
  projectId: string;
  stage?: IngestStage;
}
export const dependencies: Record<IngestStage, IngestStage[]> = {
  probe: [],
  proxy: ['probe'],
  audio: ['probe'],
  waveform: ['probe'],
  transcript: ['audio'],
  diarization: ['transcript'],
  scenes: ['probe'],
  vision: ['scenes'],
  silences: ['transcript'],
  embeddings: ['transcript', 'vision'],
  summaries: ['embeddings', 'silences', 'diarization'],
};
export const EVENT_CHANNEL = 'cutline:events';
export function redisConnection() {
  return new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
    maxRetriesPerRequest: null,
  });
}
export function ingestQueue() {
  return new Queue<IngestJob>('cutline-ingest', {
    prefix: process.env.QUEUE_PREFIX ?? 'cutline',
    connection: redisConnection(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 1000 },
    },
  });
}
export async function publish(connection: Redis, event: ProjectEvent) {
  await connection.publish(
    EVENT_CHANNEL,
    JSON.stringify(eventSchema.parse(event)),
  );
}
