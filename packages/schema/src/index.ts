import { z } from 'zod';

export const TICKS_PER_SECOND = 705_600_000;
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

// TODO(phase-1): Add timeline, operation, persistence and version schemas.
// TODO(phase-2): Add upload, ingest and WebSocket event schemas.
// TODO(phase-5): Add planner and tool schemas.
