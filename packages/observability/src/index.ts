import pino from 'pino';
import {
  Registry,
  collectDefaultMetrics,
  Counter,
  Histogram,
} from 'prom-client';
export {
  configureTracing,
  inRequestTrace,
  inJobTrace,
  traceCarrier,
  shutdownTracing,
} from './tracing';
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
  const latency = new Histogram({
    name: 'cutline_http_duration_seconds',
    help: 'HTTP response duration',
    labelNames: ['method', 'route'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15],
    registers: [registry],
  });
  return { registry, requests, latency };
}
