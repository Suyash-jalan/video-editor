import { z } from 'zod';
import { opSchema } from './ops';
export const actionSchema = z.enum([
  'unsupported',
  'clarify',
  'semantic_cut',
  'timeline_edit',
  'tighten_hook',
  'remove_repeated',
  'remove_silences',
  'remove_fillers',
  'captions',
  'target_duration',
  'chapters',
  'highlights',
  'shorts',
  'broll',
  'audio_cleanup',
  'music',
  'reference',
]);
const commandBase = z.object({}).strict();
export const commandIntentSchema = z.discriminatedUnion('intent', [
  commandBase
    .extend({
      intent: z.literal('trim_to_range'),
      clipId: z.string().optional(),
      startTicks: z.number().int().nonnegative(),
      endTicks: z.number().int().positive(),
    })
    .strict(),
  commandBase
    .extend({
      intent: z.literal('split'),
      clipId: z.string().optional(),
      atTicks: z.number().int().nonnegative(),
      rightClipId: z.string().optional(),
      phrase: z.string().max(256).optional(),
    })
    .strict(),
  commandBase
    .extend({
      intent: z.literal('delete_range'),
      startTicks: z.number().int().nonnegative(),
      endTicks: z.number().int().positive(),
    })
    .strict(),
  commandBase.extend({ intent: z.literal('remove_silences') }).strict(),
  commandBase.extend({ intent: z.literal('remove_filler_words') }).strict(),
  commandBase.extend({ intent: z.literal('add_captions') }).strict(),
  commandBase
    .extend({
      intent: z.literal('change_speed'),
      clipId: z.string().optional(),
      speed: z.number().min(0.25).max(4),
    })
    .strict(),
  commandBase
    .extend({
      intent: z.literal('change_volume'),
      clipId: z.string().optional(),
      volumeDb: z.number().min(-96).max(24),
    })
    .strict(),
  commandBase
    .extend({
      intent: z.literal('add_marker'),
      timeTicks: z.number().int().nonnegative(),
      label: z.string().min(1).max(256),
    })
    .strict(),
  commandBase
    .extend({
      intent: z.literal('move_clip'),
      clipId: z.string().min(1).optional(),
      trackId: z.string().min(1).optional(),
      startTicks: z.number().int().nonnegative(),
    })
    .strict(),
  commandBase
    .extend({
      intent: z.literal('clarify'),
      question: z.string().min(1).max(1000),
      options: z.array(z.string().min(1).max(200)).min(2).max(4),
    })
    .strict(),
  commandBase
    .extend({
      intent: z.literal('unsupported'),
      reason: z.string().min(1).max(1000),
      alternatives: z.array(z.string().min(1).max(200)).max(4),
    })
    .strict(),
]);
export type CommandIntent = z.infer<typeof commandIntentSchema>;
export const decisionSchema = z
  .object({
    actions: z.array(actionSchema).max(16).default([]),
    commands: z.array(commandIntentSchema).max(16).optional(),
    hookSeconds: z.number().min(1).max(300).default(15),
    targetDurationSec: z.number().positive().max(21600).optional(),
    count: z.number().int().min(1).max(10).default(3),
    aspect: z.enum(['original', '9:16']).default('original'),
    rationale: z.string().max(4000).optional(),
    operations: z.array(opSchema).max(100).optional(),
    selections: z
      .array(
        z
          .object({
            assetId: z.string().min(1).max(128),
            startTicks: z
              .number()
              .int()
              .nonnegative()
              .max(Number.MAX_SAFE_INTEGER),
            endTicks: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
            title: z.string().min(1).max(120),
            reason: z.string().min(1).max(1000),
          })
          .strict(),
      )
      .max(10)
      .optional(),
    cuts: z
      .array(
        z
          .object({
            assetId: z.string().min(1).max(128),
            startTicks: z
              .number()
              .int()
              .nonnegative()
              .max(Number.MAX_SAFE_INTEGER),
            endTicks: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
            reason: z.string().min(1).max(1000),
          })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict();
export type Decision = z.infer<typeof decisionSchema>;
export const planSchema = z
  .object({
    goal: z.string().max(4000),
    assumptions: z.array(z.string().max(2000)).max(50),
    steps: z
      .array(
        z
          .object({
            id: z.string(),
            intent: z.string(),
            toolNeeds: z.array(z.string()),
            expectedEffect: z.string(),
          })
          .strict(),
      )
      .max(50),
    constraints: z
      .object({
        targetDurationSec: z.number().optional(),
        aspect: z.string().optional(),
        platform: z.string().optional(),
      })
      .strict(),
    risks: z.array(z.string()).max(50),
  })
  .strict();
export type AgentPlan = z.infer<typeof planSchema>;
export const agentRunInputSchema = z
  .object({
    prompt: z.string().trim().min(1).max(4000),
    options: z
      .object({
        draftRunId: z.string().uuid().optional(),
        referenceAssetId: z.string().uuid().optional(),
        excludedActions: z.array(actionSchema).max(16).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
