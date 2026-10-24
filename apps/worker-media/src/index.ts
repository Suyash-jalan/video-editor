import { Redis } from 'ioredis';
import { createLogger } from '@cutline/observability';
const log = createLogger('worker-media', process.env.LOG_LEVEL ?? 'info');
const connection = new Redis(
  process.env.REDIS_URL ?? 'redis://localhost:6379',
  {
    maxRetriesPerRequest: null,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5000),
  },
);
connection.on('ready', () =>
  log.info(
    { mode: 'foundation' },
    'Redis connected; no media processors registered yet',
  ),
);
connection.on('error', (error: Error) =>
  log.error({ err: error }, 'Redis unavailable'),
);
// TODO(phase-2): Register ingest DAG processors, retries and cancellation.
// TODO(phase-4): Register render processors and segment cache.
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    connection.disconnect();
    process.exit(0);
  });
