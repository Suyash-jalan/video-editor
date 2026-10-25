import { z } from 'zod';

export * from './timeline';
export * from './ops';
export const ticksSchema = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);
export const serviceStatusSchema = z.object({
  ok: z.boolean(),
  detail: z.string().optional(),
});
export const healthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.literal('cutline-api'),
  checks: z.record(z.string(), serviceStatusSchema),
});
export type Health = z.infer<typeof healthSchema>;
export type ServiceStatus = z.infer<typeof serviceStatusSchema>;

export * from './media';
// TODO(phase-5): Add planner and tool schemas.
