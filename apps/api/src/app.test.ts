import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { configSchema } from './config';
const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
async function create(
  readiness: () => Promise<Record<string, { ok: boolean; detail?: string }>>,
) {
  const app = await buildApp({
    config: configSchema.parse({ LOG_LEVEL: 'silent' }),
    readiness,
  });
  apps.push(app);
  return app;
}
describe('foundation API', () => {
  it('serves liveness independently of dependencies', async () => {
    const app = await create(async () => ({ mongo: { ok: false } }));
    expect((await app.inject('/health')).json().status).toBe('ok');
  });
  it('reports unavailable dependencies as 503', async () => {
    const app = await create(async () => ({
      mongo: { ok: false, detail: 'offline' },
    }));
    const response = await app.inject('/ready');
    expect(response.statusCode).toBe(503);
    expect(response.json().checks.mongo.detail).toBe('offline');
  });
  it('reports healthy dependencies and Prometheus metrics', async () => {
    const app = await create(async () => ({ mongo: { ok: true } }));
    expect((await app.inject('/ready')).statusCode).toBe(200);
    expect((await app.inject('/metrics')).body).toContain(
      'cutline_http_requests_total',
    );
  });
  it('adds security headers and restricts CORS', async () => {
    const app = await create(async () => ({}));
    const response = await app.inject({
      url: '/health',
      headers: { origin: 'https://attacker.invalid' },
    });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['access-control-allow-origin']).not.toBe(
      'https://attacker.invalid',
    );
  });
  it('rejects invalid configuration', () => {
    expect(configSchema.safeParse({ PORT: 0 }).success).toBe(false);
  });
});
