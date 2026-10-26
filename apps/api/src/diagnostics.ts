import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { TimelineStore } from './persistence';
import type { RenderRow } from './renders';
export function registerDiagnostics(
  app: FastifyInstance,
  store: TimelineStore,
  owner: (r: FastifyRequest) => Promise<string>,
) {
  app.get('/projects/:id/diagnostics', async (request) => {
    const user = await owner(request),
      { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await store.project(user, id);
    const assets = await store.db
        .collection('assets')
        .find(
          { projectId: id },
          { projection: { status: 1, 'meta.stages': 1 } },
        )
        .limit(1000)
        .toArray(),
      renders = await store.db
        .collection<RenderRow>('renders')
        .find({ projectId: id, ownerId: user })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray();
    const stages: Record<
      string,
      { done: number; failed: number; running: number; elapsedMs: number }
    > = {};
    for (const asset of assets)
      for (const [name, raw] of Object.entries(
        (asset.meta?.stages ?? {}) as Record<
          string,
          { status: string; elapsedMs?: number }
        >,
      )) {
        const stage = (stages[name] ??= {
          done: 0,
          failed: 0,
          running: 0,
          elapsedMs: 0,
        });
        if (raw.status === 'done') stage.done++;
        if (raw.status === 'failed') stage.failed++;
        if (raw.status === 'running') stage.running++;
        stage.elapsedMs += raw.elapsedMs ?? 0;
      }
    const segments = renders.flatMap((r) => r.segments),
      percentiles = (values: number[]) => {
        const sorted = values.sort((a, b) => a - b);
        return {
          samples: sorted.length,
          p50:
            sorted[
              Math.min(sorted.length - 1, Math.floor(sorted.length * 0.5))
            ] ?? null,
          p95:
            sorted[
              Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))
            ] ?? null,
          p99:
            sorted[
              Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))
            ] ?? null,
        };
      };
    return {
      assets: assets.length,
      stages,
      renders: renders.reduce<Record<string, number>>((counts, r) => {
        counts[r.status] = (counts[r.status] ?? 0) + 1;
        return counts;
      }, {}),
      cache: {
        hits: segments.filter((s) => s.cached).length,
        segments: segments.length,
      },
      queueWaitMs: percentiles(
        segments.flatMap((s) =>
          s.queueWaitMs === undefined ? [] : [s.queueWaitMs],
        ),
      ),
      segmentMs: percentiles(
        segments.flatMap((s) =>
          s.elapsedMs === undefined ? [] : [s.elapsedMs],
        ),
      ),
      recentErrors: renders
        .filter((r) => r.error)
        .slice(0, 10)
        .map((r) => ({ id: r.id, error: r.error!.slice(0, 500) })),
      scope:
        'Most recent 100 renders and first 1000 assets in this project. Historical segments before timing instrumentation have no samples.',
    };
  });
}
