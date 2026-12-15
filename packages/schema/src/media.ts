import { z } from 'zod';
import { identifier, tick, wordSchema } from './timeline';
export const ingestStageDefinitions = {
  probe: { criticality: 'required' },
  proxy: { criticality: 'required' },
  audio: { criticality: 'required' },
  waveform: { criticality: 'optional' },
  transcript: { criticality: 'command' },
  diarization: { criticality: 'optional' },
  scenes: { criticality: 'optional' },
  vision: { criticality: 'optional' },
  silences: { criticality: 'optional' },
  embeddings: { criticality: 'optional' },
  summaries: { criticality: 'optional' },
} as const;
export const ingestStages = Object.keys(ingestStageDefinitions) as [
  keyof typeof ingestStageDefinitions,
  ...(keyof typeof ingestStageDefinitions)[],
];
export type IngestStage = keyof typeof ingestStageDefinitions;
export type AssetStageState = {
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  error?: string;
  elapsedMs?: number;
};
export type AssetWarning = {
  stage: IngestStage;
  code: string;
  message: string;
  retryable: boolean;
};
export type AssetCapabilities = {
  canEdit: boolean;
  canCaption: boolean;
  canRemoveSilence: boolean;
  canSearchVisual: boolean;
};
export function assetWarnings(
  stages: Partial<Record<IngestStage, AssetStageState>> = {},
): AssetWarning[] {
  return ingestStages.flatMap((stage) => {
    const state = stages[stage];
    if (state?.status !== 'failed') return [];
    const status = state.error?.match(/HTTP (401|403|429|5\d\d)/)?.[1];
    return [
      {
        stage,
        code: status ? `provider_http_${status}` : 'stage_failed',
        message: state.error || `${stage} stage failed`,
        retryable: status === '429' || (status !== '401' && status !== '403'),
      },
    ];
  });
}
export function assetCapabilities(asset: {
  kind: string;
  proxyKey?: string | undefined;
  meta: Record<string, unknown>;
}): AssetCapabilities {
  const states = (asset.meta.stages ?? {}) as Partial<
    Record<IngestStage, AssetStageState>
  >;
  const transcript = states.transcript?.status === 'done';
  return {
    canEdit:
      asset.kind !== 'audio' &&
      Boolean(asset.proxyKey) &&
      states.proxy?.status === 'done',
    canCaption: transcript,
    canRemoveSilence: states.silences?.status === 'done',
    canSearchVisual:
      states.scenes?.status === 'done' && states.vision?.status === 'done',
  };
}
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
  status: z.enum(['pending', 'running', 'done', 'failed', 'skipped']),
  elapsedMs: z.number().nonnegative().optional(),
  error: z.string().optional(),
});
export const transcriptSchema = z.object({
  assetId: identifier,
  projectId: identifier,
  provider: z.enum(['mock', 'faster-whisper', 'groq', 'none']),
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
