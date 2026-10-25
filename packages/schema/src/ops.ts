import { z } from 'zod';
import {
  captionSchema,
  captionStyleSchema,
  clipPropsSchema,
  clipSchema,
  identifier,
  markerSchema,
  settingsSchema,
  tick,
  timelineSchema,
  trackSchema,
} from './timeline';
export const opSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('addTrack'), track: trackSchema }).strict(),
  z.object({ type: z.literal('removeTrack'), trackId: identifier }).strict(),
  z
    .object({
      type: z.literal('updateTrack'),
      trackId: identifier,
      props: trackSchema.omit({ id: true }).partial(),
    })
    .strict(),
  z.object({ type: z.literal('insertClip'), clip: clipSchema }).strict(),
  z.object({ type: z.literal('deleteClip'), clipId: identifier }).strict(),
  z
    .object({
      type: z.literal('splitClip'),
      clipId: identifier,
      atTicks: tick,
      rightClipId: identifier,
    })
    .strict(),
  z
    .object({
      type: z.literal('trimClip'),
      clipId: identifier,
      edge: z.enum(['start', 'end']),
      toTicks: tick,
    })
    .strict(),
  z
    .object({
      type: z.literal('moveClip'),
      clipId: identifier,
      trackId: identifier,
      startTicks: tick,
    })
    .strict(),
  z
    .object({
      type: z.literal('rippleDelete'),
      trackId: identifier.optional(),
      startTicks: tick,
      endTicks: tick,
    })
    .strict(),
  z
    .object({
      type: z.literal('setClipProps'),
      clipId: identifier,
      props: clipPropsSchema.partial(),
    })
    .strict(),
  z
    .object({
      type: z.literal('addCaptionSegments'),
      segments: z.array(captionSchema).min(1).max(5000),
    })
    .strict(),
  z
    .object({
      type: z.literal('updateCaptionSegment'),
      id: identifier,
      props: captionSchema.omit({ id: true }).partial(),
    })
    .strict(),
  z
    .object({
      type: z.literal('removeCaptionSegments'),
      ids: z.array(identifier).min(1).max(5000),
    })
    .strict(),
  z
    .object({
      type: z.literal('setCaptionStyle'),
      ids: z.array(identifier).min(1).max(5000),
      style: captionStyleSchema,
    })
    .strict(),
  z.object({ type: z.literal('addMarker'), marker: markerSchema }).strict(),
  z.object({ type: z.literal('removeMarker'), id: identifier }).strict(),
  z
    .object({
      type: z.literal('setProjectSettings'),
      settings: settingsSchema.partial(),
    })
    .strict(),
  // Internal inverse/restore operation; rejected by public ops endpoints.
  z.object({ type: z.literal('restoreState'), state: timelineSchema }).strict(),
]);
export type Op = z.infer<typeof opSchema>;
export const opGroupSchema = z
  .object({
    baseSeq: tick,
    groupId: identifier,
    ops: z.array(opSchema).min(1).max(2000),
  })
  .strict();
