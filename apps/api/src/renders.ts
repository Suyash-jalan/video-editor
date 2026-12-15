import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { tick, type Asset } from '@cutline/schema';
import { compile, subtitles, type RenderPlan } from '@cutline/render-graph';
import { Storage } from '@cutline/storage';
import { renderFlow, traced, type RenderJob } from '@cutline/queue';
import { ApiError, type TimelineStore } from './persistence';
import type { AgentRow } from './agent-types';
import { changedDraftRange } from './draft-range';
export interface RenderRow {
  _id: string;
  id: string;
  projectId: string;
  ownerId: string;
  seq: number;
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  preset: 'youtube-1080p' | 'shorts-1080x1920' | 'draft-540p';
  plan: RenderPlan;
  segments: {
    status: 'queued' | 'done';
    cached: boolean;
    key: string;
    elapsedMs?: number;
    queueWaitMs?: number;
  }[];
  audioKey?: string;
  outputKey?: string;
  pct: number;
  error?: string;
  createdAt: string;
}
export async function registerRenders(
  app: FastifyInstance,
  store: TimelineStore,
  owner: (r: FastifyRequest) => Promise<string>,
) {
  let flow: ReturnType<typeof renderFlow> | undefined;
  const storage = new Storage();
  app.addHook('onClose', async () => {
    if (flow) {
      const client = await flow.client;
      await flow.close();
      client.disconnect();
    }
    storage.client.destroy();
  });
  const get = async (request: FastifyRequest) => {
    const user = await owner(request),
      { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const row = await store.db
      .collection<RenderRow>('renders')
      .findOne({ id, ownerId: user });
    if (!row) throw new ApiError(404, 'Render not found');
    await store.project(user, row.projectId);
    return row;
  };
  app.get('/projects/:id/export-notes', async (request) => {
    const user = await owner(request),
      { id } = z.object({ id: z.string().uuid() }).parse(request.params),
      { seq } = z
        .object({ seq: z.coerce.number().int().nonnegative() })
        .parse(request.query);
    const { timeline } = await store.load(user, id, seq),
      used = [...new Set(timeline.clips.map((c) => c.assetId))],
      assets = await store.db
        .collection<Asset>('assets')
        .find({ projectId: id, id: { $in: used } }, { projection: { _id: 0 } })
        .limit(1000)
        .toArray();
    return {
      seq,
      srt: subtitles(timeline.captions, 'srt'),
      vtt: subtitles(timeline.captions, 'vtt'),
      licenses: assets.map((a) => ({
        assetId: a.id,
        name: String(a.meta.name ?? a.id),
        source: a.source,
        license: a.license ?? null,
      })),
      truncated: used.length > 1000,
      note: 'Browser preview approximates crop/effects and timing. The FFmpeg render is authoritative.',
    };
  });
  app.post(
    '/projects/:id/renders',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const user = await owner(request),
        { id } = z.object({ id: z.string().uuid() }).parse(request.params),
        input = z
          .object({
            preset: z.enum(['youtube-1080p', 'shorts-1080x1920', 'draft-540p']),
            seq: tick,
            draftRunId: z.string().uuid().optional(),
            range: z
              .object({ startTicks: tick, endTicks: tick })
              .strict()
              .optional(),
          })
          .strict()
          .parse(request.body);
      await store.project(user, id);
      if (
        (await store.db.collection<RenderRow>('renders').countDocuments({
          ownerId: user,
          status: { $in: ['queued', 'running'] },
        })) >= 2
      )
        throw new ApiError(429, 'At most two active renders are allowed');
      let { timeline } = await store.load(user, id, input.seq),
        range = input.range;
      if (input.draftRunId) {
        if (input.preset !== 'draft-540p')
          throw new ApiError(422, 'Draft previews use the draft-540p preset');
        const run = await store.db.collection<AgentRow>('agentRuns').findOne({
          id: input.draftRunId,
          ownerId: user,
          projectId: id,
          status: 'draft_ready',
        });
        if (!run?.draft || run.baseSeq !== input.seq)
          throw new ApiError(
            409,
            'Draft is unavailable or its base version changed',
          );
        timeline = run.draft;
        if (!range && run.diff) {
          const base = (await store.load(user, id, input.seq)).timeline,
            changed = changedDraftRange(base, timeline, run.diff);
          if (changed) range = changed;
        }
      }
      const assets = await store.db
        .collection<Asset>('assets')
        .find({ projectId: id }, { projection: { _id: 0 } })
        .toArray();
      let plan: RenderPlan;
      try {
        plan = compile(timeline, assets, input.preset, range);
      } catch (error) {
        throw new ApiError(
          422,
          error instanceof Error ? error.message : 'Invalid render timeline',
        );
      }
      if (JSON.stringify(plan).length > 8 * 1024 ** 2)
        throw new ApiError(413, 'Render plan exceeds the local 8 MB limit');
      const renderId = randomUUID(),
        row: RenderRow = {
          _id: renderId,
          id: renderId,
          projectId: id,
          ownerId: user,
          seq: input.seq,
          status: 'queued',
          preset: input.preset,
          plan,
          segments: plan.segments.map(() => ({
            status: 'queued',
            cached: false,
            key: '',
          })),
          pct: 0,
          createdAt: new Date().toISOString(),
        };
      await store.db.collection<RenderRow>('renders').insertOne(row);
      flow ??= renderFlow();
      try {
        await flow.add({
          name: 'finalize',
          queueName: 'cutline-render',
          data: traced({ renderId, kind: 'finalize' } satisfies RenderJob),
          opts: { jobId: `render-${renderId}-parent`, attempts: 3 },
          children: [
            ...plan.segments.map((segment) => ({
              name: 'segment',
              queueName: 'cutline-render',
              data: traced({
                renderId,
                kind: 'segment',
                index: segment.index,
              } satisfies RenderJob),
              opts: {
                jobId: `render-${renderId}-${segment.index}`,
                attempts: 3,
                failParentOnFailure: true,
                backoff: { type: 'exponential', delay: 1000 },
              },
            })),
            {
              name: 'audio',
              queueName: 'cutline-render',
              data: traced({ renderId, kind: 'audio' } satisfies RenderJob),
              opts: {
                jobId: `render-${renderId}-audio`,
                attempts: 3,
                failParentOnFailure: true,
                backoff: { type: 'exponential', delay: 1000 },
              },
            },
          ],
        });
      } catch (error) {
        await store.db.collection<RenderRow>('renders').updateOne(
          { id: renderId },
          {
            $set: {
              status: 'failed',
              error: 'Queue submission failed; retry export',
            },
          },
        );
        throw error;
      }
      return reply.code(202).send({ renderId, status: 'queued' });
    },
  );
  app.get('/projects/:id/renders', async (request) => {
    const user = await owner(request),
      { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await store.project(user, id);
    return store.db
      .collection<RenderRow>('renders')
      .find(
        { projectId: id, ownerId: user },
        { projection: { _id: 0, plan: 0 } },
      )
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
  });
  app.get('/renders/:id', async (request) => {
    const { plan: _, _id: __, ...row } = await get(request);
    void _;
    void __;
    return row;
  });
  app.post('/renders/:id/cancel', async (request) => {
    const row = await get(request);
    if (row.status === 'done')
      throw new ApiError(409, 'Render already completed');
    await store.db
      .collection<RenderRow>('renders')
      .updateOne(
        { id: row.id, status: { $ne: 'done' } },
        { $set: { status: 'canceled' } },
      );
    return { renderId: row.id, status: 'canceled' };
  });
  app.get('/renders/:id/download-url', async (request) => {
    const row = await get(request);
    if (row.status !== 'done' || !row.outputKey)
      throw new ApiError(409, 'Render is not ready');
    return { url: await storage.signed(row.outputKey, true) };
  });
}
