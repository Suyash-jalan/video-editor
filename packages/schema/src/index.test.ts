import { describe, expect, it } from 'vitest';
import { healthSchema, ticksSchema, TICKS_PER_SECOND } from './index';
describe('shared contracts', () => {
  it('accepts only safe, nonnegative integer ticks', () => {
    for (const invalid of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1])
      expect(ticksSchema.safeParse(invalid).success).toBe(false);
    expect(ticksSchema.parse(TICKS_PER_SECOND)).toBe(TICKS_PER_SECOND);
  });
  it('represents failed readiness honestly', () => {
    expect(
      healthSchema.parse({
        status: 'degraded',
        service: 'cutline-api',
        checks: { mongo: { ok: false, detail: 'unavailable' } },
      }).status,
    ).toBe('degraded');
  });
});
