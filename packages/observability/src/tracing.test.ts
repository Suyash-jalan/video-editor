import { it, expect } from 'vitest';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import {
  configureTracing,
  inJobTrace,
  traceCarrier,
  shutdownTracing,
} from './tracing';
it('preserves a trace across serialized queue headers and records failures', async () => {
  const exporter = new InMemorySpanExporter();
  await configureTracing('test', exporter);
  await inJobTrace('request', undefined, async () => {
    const carrier = JSON.parse(JSON.stringify(traceCarrier())) as Record<
      string,
      string
    >;
    expect(carrier.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    await expect(
      inJobTrace('worker', carrier, async () => {
        throw new Error('synthetic failure');
      }),
    ).rejects.toThrow('synthetic failure');
  });
  const spans = exporter.getFinishedSpans(),
    root = spans.find((s) => s.name === 'request')!,
    child = spans.find((s) => s.name === 'worker')!;
  expect(child.spanContext().traceId).toBe(root.spanContext().traceId);
  expect(child.parentSpanContext?.spanId).toBe(root.spanContext().spanId);
  expect(child.events[0]!.name).toBe('exception');
  await shutdownTracing();
});
