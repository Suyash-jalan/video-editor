import Fastify, { type FastifyBaseLogger } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import {
  createLogger,
  createMetrics,
  inRequestTrace,
} from '@cutline/observability';
import { healthSchema, type ServiceStatus } from '@cutline/schema';
import { configSchema, type Config } from './config';
import { checkDependencies } from './readiness';
import { allowedWebOrigins } from './origin';
import { registerProjects } from './projects';
import type { TimelineStore } from './persistence';

export async function buildApp(
  options: {
    config?: Config;
    readiness?: () => Promise<Record<string, ServiceStatus>>;
    store?: TimelineStore;
    backgroundWorkers?: boolean;
  } = {},
) {
  const config = options.config ?? configSchema.parse(process.env);
  const app = Fastify({
    loggerInstance: createLogger('api', config.LOG_LEVEL) as FastifyBaseLogger,
    bodyLimit: 1_048_576,
    requestTimeout: 15_000,
  });
  const metrics = createMetrics();
  const spans = new WeakMap<object, ReturnType<typeof inRequestTrace>>();
  app.addHook('onRequest', (request, _reply, done) => {
    const span = inRequestTrace(
      request.headers,
      `${request.method} ${request.routeOptions.url ?? 'unmatched'}`,
      done,
    );
    spans.set(request, span);
  });
  await app.register(cors, {
    origin: allowedWebOrigins(config.WEB_ORIGIN),
    credentials: true,
  });
  await app.register(helmet);
  // The editor polls ingest, agent, and export state concurrently. Keep a bounded
  // general limit above that normal traffic; auth/agent routes have tighter caps.
  await app.register(rateLimit, { max: 600, timeWindow: '1 minute' });
  app.addHook('onResponse', async (request, reply) => {
    const span = spans.get(request);
    span?.setAttribute('http.response.status_code', reply.statusCode);
    span?.end();
    metrics.latency.observe(
      {
        method: request.method,
        route: request.routeOptions.url ?? 'unmatched',
      },
      reply.elapsedTime / 1000,
    );
    metrics.requests.inc({
      method: request.method,
      route: request.routeOptions.url ?? 'unmatched',
      status: reply.statusCode,
    });
  });
  app.get('/health', async () =>
    healthSchema.parse({ status: 'ok', service: 'cutline-api', checks: {} }),
  );
  app.get('/ready', async (_request, reply) => {
    const checks = await (
      options.readiness ?? (() => checkDependencies(config))
    )();
    const ok = Object.values(checks).every((entry) => entry.ok);
    return reply.code(ok ? 200 : 503).send(
      healthSchema.parse({
        status: ok ? 'ok' : 'degraded',
        service: 'cutline-api',
        checks,
      }),
    );
  });
  app.get('/metrics', async (_request, reply) =>
    reply
      .type(metrics.registry.contentType)
      .send(await metrics.registry.metrics()),
  );
  app.addHook('onClose', async () => metrics.registry.clear());
  await registerProjects(
    app,
    config,
    options.store,
    options.backgroundWorkers ?? false,
  );
  return app;
}
