import {
  context,
  propagation,
  trace,
  SpanStatusCode,
  type Span,
} from '@opentelemetry/api';
import type { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import type { SpanExporter } from '@opentelemetry/sdk-trace-base';
let provider: NodeTracerProvider | undefined;
export async function configureTracing(
  service: string,
  exporter?: SpanExporter,
) {
  if (provider) return;
  const [
    { NodeTracerProvider },
    { BatchSpanProcessor, SimpleSpanProcessor },
    { OTLPTraceExporter },
    { resourceFromAttributes },
  ] = await Promise.all([
    import('@opentelemetry/sdk-trace-node'),
    import('@opentelemetry/sdk-trace-base'),
    import('@opentelemetry/exporter-trace-otlp-http'),
    import('@opentelemetry/resources'),
  ]);
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ 'service.name': service }),
    spanProcessors: exporter
      ? [new SimpleSpanProcessor(exporter)]
      : endpoint
        ? [
            new BatchSpanProcessor(
              new OTLPTraceExporter({
                url: `${endpoint.replace(/\/$/, '')}/v1/traces`,
              }),
            ),
          ]
        : [],
  });
  provider.register();
}
export const traceCarrier = () => {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier;
};
export function inRequestTrace(
  headers: Record<string, unknown>,
  name: string,
  done: () => void,
): Span {
  const carrier = Object.fromEntries(
    Object.entries(headers).filter(
      (pair): pair is [string, string] => typeof pair[1] === 'string',
    ),
  );
  const parent = propagation.extract(context.active(), carrier),
    span = trace.getTracer('cutline').startSpan(name, {}, parent);
  context.with(trace.setSpan(parent, span), done);
  return span;
}
export async function inJobTrace<T>(
  name: string,
  carrier: Record<string, string> | undefined,
  work: () => Promise<T>,
): Promise<T> {
  const parent = propagation.extract(context.active(), carrier ?? {});
  return context.with(parent, () =>
    trace.getTracer('cutline').startActiveSpan(name, async (span) => {
      try {
        return await work();
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        if (error instanceof Error) span.recordException(error);
        throw error;
      } finally {
        span.end();
      }
    }),
  );
}
export async function shutdownTracing() {
  await provider?.shutdown();
}
