import { beforeEach, describe, expect, it } from 'vitest';
import {
  ProviderFailure,
  providerHttpFailure,
  resetProviderReliabilityForTests,
  withProviderReliability,
} from './provider-reliability';

beforeEach(resetProviderReliabilityForTests);

describe('provider reliability wrapper', () => {
  it('does not retry authentication failures and surfaces a clear message', async () => {
    let calls = 0;
    await expect(
      withProviderReliability('auth-test', async () => {
        calls++;
        providerHttpFailure(new Response('', { status: 401 }), 'Planner');
      }),
    ).rejects.toMatchObject({
      kind: 'auth',
      message: expect.stringContaining('invalid credentials'),
    });
    expect(calls).toBe(1);
  });

  it('honors Retry-After before retrying a rate-limited call', async () => {
    const delays: number[] = [];
    let calls = 0;
    const result = await withProviderReliability(
      'rate-test',
      async () => {
        calls++;
        if (calls === 1) {
          const response = new Response('', {
            status: 429,
            headers: { 'retry-after': '3' },
          });
          providerHttpFailure(response, 'Speech');
        }
        return 'ok';
      },
      {
        sleep: async (ms) => {
          delays.push(ms);
        },
        random: () => 0,
      },
    );
    expect(result).toBe('ok');
    expect(delays).toEqual([3000]);
  });

  it('retries transient server failures and succeeds on the third attempt', async () => {
    let calls = 0;
    const result = await withProviderReliability(
      'transient-test',
      async () => {
        calls++;
        if (calls < 3)
          providerHttpFailure(new Response('', { status: 503 }), 'Vision');
        return 'ok';
      },
      { sleep: async () => undefined, random: () => 0 },
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('opens after five failed requests and closes after the cooldown', async () => {
    let now = 1000;
    for (let i = 0; i < 5; i++)
      await expect(
        withProviderReliability(
          'breaker-test',
          async () =>
            providerHttpFailure(new Response('', { status: 503 }), 'Planner'),
          { attempts: 1, now: () => now },
        ),
      ).rejects.toBeInstanceOf(ProviderFailure);
    let called = false;
    await expect(
      withProviderReliability(
        'breaker-test',
        async () => {
          called = true;
          return 1;
        },
        { now: () => now },
      ),
    ).rejects.toMatchObject({
      message: expect.stringContaining('circuit is open'),
    });
    expect(called).toBe(false);
    now += 60_001;
    await expect(
      withProviderReliability('breaker-test', async () => 'closed', {
        now: () => now,
      }),
    ).resolves.toBe('closed');
  });

  it('does not count request or credential errors against the circuit breaker', async () => {
    for (let i = 0; i < 8; i++)
      await expect(
        withProviderReliability('request-test', async () =>
          providerHttpFailure(new Response('', { status: 400 }), 'Planner'),
        ),
      ).rejects.toMatchObject({ kind: 'unsupported' });
    await expect(
      withProviderReliability('request-test', async () => 'still available'),
    ).resolves.toBe('still available');
  });

  it('caps concurrent calls for one project', async () => {
    let active = 0,
      peak = 0,
      release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const task = () =>
      withProviderReliability(
        'concurrency-test',
        async () => {
          active++;
          peak = Math.max(peak, active);
          await hold;
          active--;
        },
        { projectId: 'same-project', concurrency: 1 },
      );
    const first = task(),
      second = task();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(peak).toBe(1);
    release();
    await Promise.all([first, second]);
    expect(peak).toBe(1);
  });
});
