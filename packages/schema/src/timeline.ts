import { z } from 'zod';

export const TICKS_PER_SECOND = 705_600_000;
export const tick = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const identifier = z.string().min(1).max(128);
const finite = z.number().finite();
export const fpsSchema = z
  .object({
    numerator: z.number().int().positive().max(120000),
    denominator: z.number().int().positive().max(1001),
  })
  .strict();
export const settingsSchema = z
  .object({
    fps: fpsSchema,
    width: z.number().int().min(16).max(8192),
    height: z.number().int().min(16).max(8192),
  })
  .strict();
export const assetSchema = z
  .object({
    id: identifier,
    projectId: identifier,
    kind: z.enum(['video', 'audio', 'image', 'music', 'generated']),
    storageKey: z.string().max(2048),
    proxyKey: z.string().max(2048).optional(),
    durationTicks: tick,
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    fps: fpsSchema.optional(),
    hasAudio: z.boolean(),
    status: z.enum(['processing', 'ready', 'failed']),
    warnings: z
      .array(
        z
          .object({
            stage: z.string(),
            code: z.string(),
            message: z.string(),
            retryable: z.boolean(),
          })
          .strict(),
      )
      .optional(),
    capabilities: z
      .object({
        canEdit: z.boolean(),
        canCaption: z.boolean(),
        canRemoveSilence: z.boolean(),
        canSearchVisual: z.boolean(),
      })
      .strict()
      .optional(),
    source: z.enum(['upload', 'stock', 'generated']),
    license: z
      .object({
        name: z.string().min(1).max(256),
        url: z.string().url().optional(),
        attribution: z.string().max(2048).optional(),
      })
      .optional(),
    checksum: z.string().max(256),
    meta: z.record(z.string(), z.unknown()),
  })
  .strict();
export const trackSchema = z
  .object({
    id: identifier,
    kind: z.enum(['video', 'broll', 'audio', 'music', 'caption']),
    name: z.string().max(256),
    order: z.number().int(),
    muted: z.boolean(),
    locked: z.boolean(),
    gainDb: finite.min(-96).max(24),
  })
  .strict();
export const transformSchema = z
  .object({
    x: finite,
    y: finite,
    scale: finite.min(0.01).max(100),
    rotation: finite,
    crop: z
      .object({
        x: finite.min(0),
        y: finite.min(0),
        width: finite.positive(),
        height: finite.positive(),
      })
      .strict()
      .optional(),
  })
  .strict();
export const effectSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('duck'),
      gainDb: finite.min(-36).max(0),
      ranges: z
        .array(z.object({ startTicks: tick, endTicks: tick }).strict())
        .max(1000),
    })
    .strict(),
  z
    .object({ type: z.literal('denoise'), amount: finite.min(0).max(1) })
    .strict(),
  z
    .object({ type: z.literal('brightness'), amount: finite.min(-1).max(1) })
    .strict(),
]);
export const clipPropsSchema = z
  .object({
    speed: finite.min(0.25).max(4),
    volumeDb: finite.min(-96).max(24),
    fades: z.object({ inTicks: tick, outTicks: tick }).strict(),
    transform: transformSchema,
    effects: z.array(effectSchema).max(20),
  })
  .strict();
export const clipSchema = clipPropsSchema
  .extend({
    id: identifier,
    trackId: identifier,
    assetId: identifier,
    startTicks: tick,
    inTicks: tick,
    outTicks: tick,
    meta: z
      .object({
        origin: z.enum(['user', 'agent']),
        agentRunId: identifier.optional(),
        protected: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();
export const captionStyleSchema = z.enum(['clean', 'bold']);
export const wordSchema = z
  .object({
    text: z.string().min(1).max(256),
    startTicks: tick,
    endTicks: tick,
    speaker: z.string().max(64).optional(),
  })
  .strict();
export const captionSchema = z
  .object({
    id: identifier,
    startTicks: tick,
    endTicks: tick,
    words: z.array(wordSchema).min(1).max(200),
    style: captionStyleSchema,
  })
  .strict();
export const markerSchema = z
  .object({
    id: identifier,
    timeTicks: tick,
    label: z.string().min(1).max(256),
  })
  .strict();
export const timelineSchema = z
  .object({
    id: identifier,
    projectId: identifier,
    version: tick,
    settings: settingsSchema,
    tracks: z.array(trackSchema).max(100),
    clips: z.array(clipSchema).max(100000),
    captions: z.array(captionSchema).max(100000),
    markers: z.array(markerSchema).max(10000),
  })
  .strict();
export const projectSchema = z
  .object({
    id: identifier,
    ownerId: identifier,
    name: z.string().min(1).max(200),
    ...settingsSchema.shape,
    createdAt: z.string(),
    updatedAt: z.string(),
    headVersion: tick,
  })
  .strict();
export type Asset = z.infer<typeof assetSchema>;
export type Track = z.infer<typeof trackSchema>;
export type Clip = z.infer<typeof clipSchema>;
export type Timeline = z.infer<typeof timelineSchema>;
export type CaptionSegment = z.infer<typeof captionSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Fps = z.infer<typeof fpsSchema>;
export function emptyTimeline(projectId: string): Timeline {
  return {
    id: projectId,
    projectId,
    version: 0,
    settings: {
      fps: { numerator: 30, denominator: 1 },
      width: 1920,
      height: 1080,
    },
    tracks: [],
    clips: [],
    captions: [],
    markers: [],
  };
}
