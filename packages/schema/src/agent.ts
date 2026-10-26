import { z } from 'zod';
export const actionSchema = z.enum([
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
export const decisionSchema = z
  .object({
    actions: z.array(actionSchema).min(1).max(16),
    hookSeconds: z.number().min(1).max(300).default(15),
    targetDurationSec: z.number().positive().max(21600).optional(),
    count: z.number().int().min(1).max(10).default(3),
    aspect: z.enum(['original', '9:16']).default('original'),
  })
  .strict();
export type Decision = z.infer<typeof decisionSchema>;
export const planSchema = z
  .object({
    goal: z.string().max(4000),
    assumptions: z.array(z.string().max(2000)).max(50),
    steps: z
      .array(
        z.object({
          id: z.string(),
          intent: z.string(),
          toolNeeds: z.array(z.string()),
          expectedEffect: z.string(),
        }),
      )
      .max(50),
    constraints: z.object({
      targetDurationSec: z.number().optional(),
      aspect: z.string().optional(),
      platform: z.string().optional(),
    }),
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
