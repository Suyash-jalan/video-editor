import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { agentRunInputSchema } from '@cutline/schema';
import { ApiError, type TimelineStore } from './persistence';
import { numberEnv } from './agent-types';
import { createAgentService } from './agent-service';
import { registerShorts } from './shorts';
import { registerDiagnostics } from './diagnostics';
export type { AgentRow } from './agent-types';
export async function registerAgent(
  app: FastifyInstance,
  store: TimelineStore,
  owner: (r: FastifyRequest) => Promise<string>,
  startOnBoot = false,
) {
  registerShorts(app, store, owner);
  registerDiagnostics(app, store, owner);
  const service = createAgentService(app, store, startOnBoot),
    { rows, finish } = service;
  const get = async (request: FastifyRequest) => {
    const user = await owner(request),
      { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const row = await rows().findOne({ id, ownerId: user });
    if (!row) throw new ApiError(404, 'Agent run not found');
    await store.project(user, row.projectId);
    return row;
  };
  app.post(
    '/projects/:id/agent/runs',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const user = await owner(request),
        { id } = z.object({ id: z.string().uuid() }).parse(request.params),
        input = agentRunInputSchema.parse(request.body);
      const project = await store.project(user, id),
        runId = randomUUID(),
        reserve = numberEnv('AGENT_RUN_TOKEN_BUDGET', 20000),
        usd =
          (process.env.LLM_PROVIDER ?? 'mock') === 'mock'
            ? 0
            : numberEnv('AGENT_RUN_USD_BUDGET', 2);
      await store.client.withSession((session) =>
        session.withTransaction(async () => {
          const budget = await store.db
            .collection('projects')
            .findOne({ id, ownerId: user }, { session });
          if (!budget) throw new ApiError(404, 'Project not found');
          if (
            Number(budget.agentSpentTokens ?? 0) +
              Number(budget.agentReservedTokens ?? 0) +
              reserve >
              numberEnv('AGENT_PROJECT_TOKEN_BUDGET', 200000) ||
            Number(budget.agentSpentUSD ?? 0) +
              Number(budget.agentReservedUSD ?? 0) +
              usd >
              numberEnv('AGENT_PROJECT_USD_BUDGET', 20)
          )
            throw new ApiError(429, 'Project agent budget exceeded');
          await store.db
            .collection('projects')
            .updateOne(
              { id, ownerId: user },
              { $inc: { agentReservedTokens: reserve, agentReservedUSD: usd } },
              { session },
            );
          await rows().insertOne(
            {
              _id: runId,
              id: runId,
              ownerId: user,
              projectId: id,
              prompt: input.prompt,
              options: input.options ?? {},
              baseSeq: project.headVersion,
              status: 'queued',
              createdAt: new Date().toISOString(),
              provider: process.env.LLM_PROVIDER ?? 'mock',
              reservedTokens: reserve,
              reservedUSD: usd,
              usage: {
                inputTokens: 0,
                outputTokens: 0,
                costUSD: 0,
                estimated: false,
              },
              events: [],
            },
            { session },
          );
        }),
      );
      try {
        await service.enqueue(runId);
      } catch (error) {
        const row = await rows().findOne({ id: runId });
        if (row)
          await finish(
            row,
            'failed',
            { error: 'Queue submission failed' },
            row.usage,
          );
        throw error;
      }
      return reply.code(202).send({ runId, status: 'queued' });
    },
  );
  app.get('/projects/:id/agent/runs', async (request) => {
    const user = await owner(request),
      { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await store.project(user, id);
    return rows()
      .find(
        { projectId: id, ownerId: user },
        { projection: { _id: 0, draft: 0, ops: 0 } },
      )
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();
  });
  app.get('/agent/runs/:id', async (request) => {
    const row = await get(request);
    return { ...row, _id: undefined };
  });
  for (const action of ['reject', 'cancel'] as const)
    app.post(`/agent/runs/:id/${action}`, async (request) => {
      const row = await get(request);
      if (row.status === 'committed' || row.status === 'committing')
        throw new ApiError(
          409,
          'Committed or committing edits must be handled through timeline history',
        );
      if (action === 'reject' && row.status !== 'draft_ready')
        throw new ApiError(409, 'Only a ready draft can be rejected');
      await rows().updateOne(
        { id: row.id, status: { $nin: ['committed', 'committing'] } },
        { $set: { status: action === 'reject' ? 'rejected' : 'canceled' } },
      );
      service.cancel(row.id);
      return {
        runId: row.id,
        status: action === 'reject' ? 'rejected' : 'canceled',
      };
    });
  app.post('/agent/runs/:id/commit', async (request) => {
    const row = await get(request);
    if (row.status === 'committed') return { seq: row.committedSeq };
    if (!['draft_ready', 'committing'].includes(row.status) || !row.ops)
      throw new ApiError(409, 'Agent draft is not ready');
    if (row.ops.length === 0)
      throw new ApiError(409, 'Draft contains no changes');
    const claim = await rows().updateOne(
      { id: row.id, status: { $in: ['draft_ready', 'committing'] } },
      { $set: { status: 'committing' } },
    );
    if (!claim.matchedCount) throw new ApiError(409, 'Draft status changed');
    try {
      const result = await store.append(
        row.ownerId,
        row.projectId,
        { baseSeq: row.baseSeq, groupId: `agent-${row.id}`, ops: row.ops },
        'edit',
        undefined,
        'agent',
        row.id,
      );
      await rows().updateOne(
        { id: row.id },
        { $set: { status: 'committed', committedSeq: result.seq } },
      );
      return result;
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 409)
        await rows().updateOne(
          { id: row.id, status: 'committing' },
          { $set: { status: 'draft_ready', error: error.message } },
        );
      throw error;
    }
  });
  return service;
}
