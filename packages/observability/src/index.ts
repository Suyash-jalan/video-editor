import pino from 'pino';
import { Registry, collectDefaultMetrics, Counter } from 'prom-client';
export function createLogger(service: string, level = 'info') {
  return pino({
    name: service,
    level,
    redact: [
      'req.headers.authorization',
      'req.headers.cookie',
      'password',
      'secret',
      'token',
    ],
  });
}
export function createMetrics() {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: 'cutline_' });
  const requests = new Counter({
    name: 'cutline_http_requests_total',
    help: 'Completed HTTP requests',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });
  return { registry, requests };
}
// TODO(phase-7): Add cross-process OTel traces, job metrics and dashboards.
