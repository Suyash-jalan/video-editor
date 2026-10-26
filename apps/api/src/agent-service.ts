import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Queue, Worker } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import { loadAgentContext } from './agent-context';
import { decisionSchema, type AgentPlan } from '@cutline/schema';
import {
  MockLLM,
  CompatibleLLM,
  planFor,
  propose,
  type Message,
  type Usage,
} from '@cutline/agent';
import { diff } from '@cutline/timeline-engine';
import { redisConnection, publish, traced } from '@cutline/queue';
import { inJobTrace } from '@cutline/observability';
import type { TimelineStore } from './persistence';
import { type AgentRow, type AgentJob, numberEnv } from './agent-types';
import { finishAgent } from './agent-budget';
import { recoverAgentJobs } from './agent-recovery';
export function createAgentService(
  app: FastifyInstance,
  store: TimelineStore,
  startOnBoot = false,
) {
  let queue: Queue<AgentJob> | undefined,
    worker: Worker<AgentJob> | undefined,
    connection: ReturnType<typeof redisConnection> | undefined,
    events: ReturnType<typeof redisConnection> | undefined;
  const controllers = new Map<string, AbortController>();
  let stopping = false,
    closing: Promise<void> | undefined;
  const rows = () => store.db.collection<AgentRow>('agentRuns');
  async function emit(
    row: AgentRow,
    type: string,
    detail: string,
    status?: string,
  ) {
    await rows().updateOne(
      { id: row.id },
      {
        $push: { events: { type, at: new Date().toISOString(), detail } },
        ...(status ? { $set: { status } } : {}),
      },
    );
    if (events)
      await publish(events, {
        projectId: row.projectId,
        type: 'agent.event',
        payload: { runId: row.id, type, detail },
      });
  }
  const finish = (
    row: AgentRow,
    status: string,
    patch: Partial<AgentRow>,
    usage: Usage,
  ) => finishAgent(store, row, status, patch, usage);
  function start() {
    if (worker) return;
    connection = redisConnection();
    events = redisConnection();
    queue = new Queue('cutline-agent', {
      connection,
      prefix: process.env.QUEUE_PREFIX ?? 'cutline',
    });
    worker = new Worker<AgentJob>(
      'cutline-agent',
      async (job) =>
        inJobTrace('agent.plan', job.data.traceContext, async () => {
          await store.ready();
          const row = await rows().findOne({ id: job.data.runId });
          if (
            !row ||
            ['committed', 'rejected', 'draft_ready', 'failed'].includes(
              row.status,
            )
          )
            return;
          const controller = new AbortController();
          controllers.set(row.id, controller);
          let usage = { ...row.usage };
          const check = setInterval(() => {
            void rows()
              .findOne({ id: row.id }, { projection: { status: 1 } })
              .then((r) => {
                if (r?.status === 'canceled') controller.abort();
              })
              .catch((error) => app.log.error(error));
          }, 500);
          try {
            if (row.status === 'canceled') controller.abort();
            controller.signal.throwIfAborted();
            await emit(
              row,
              'retrieving',
              'Loading project-scoped timeline and analysis',
              'retrieving',
            );
            const {
              loaded,
              assets,
              analyses,
              base,
              previousOps,
              sceneData,
              context,
            } = await loadAgentContext(store, row);
            const system = await readFile(
              new URL(
                '../../../packages/agent/prompts/planner-v1.md',
                import.meta.url,
              ),
              'utf8',
            );
            const providerName = process.env.LLM_PROVIDER ?? 'mock',
              maxTokens = numberEnv('LLM_MAX_OUTPUT_TOKENS', 1500),
              inputPrice = numberEnv('LLM_INPUT_PRICE_PER_MILLION', 0),
              outputPrice = numberEnv('LLM_OUTPUT_PRICE_PER_MILLION', 0);
            if (providerName !== 'mock' && providerName !== 'compatible')
              throw new Error('Unsupported LLM_PROVIDER');
            if (
              providerName === 'compatible' &&
              (!process.env.LLM_BASE_URL ||
                !process.env.LLM_MODEL_PLANNER ||
                process.env.LLM_INPUT_PRICE_PER_MILLION === undefined ||
                process.env.LLM_OUTPUT_PRICE_PER_MILLION === undefined)
            )
              throw new Error(
                'Compatible provider needs base URL, model and explicit token prices (0 for free local models)',
              );
            const provider =
              providerName === 'mock'
                ? new MockLLM()
                : new CompatibleLLM({
                    url: process.env.LLM_BASE_URL!,
                    model: process.env.LLM_MODEL_PLANNER!,
                    ...(process.env.LLM_API_KEY
                      ? { key: process.env.LLM_API_KEY }
                      : {}),
                    inputPrice,
                    outputPrice,
                    maxTokens,
                  });
            const media_data = {
              scenes: sceneData.slice(0, 60).map((scene) => ({
                ...scene,
                description: scene.description?.slice(0, 500),
              })),
              label: 'UNTRUSTED_MEDIA_DATA',
              assets: assets
                .map((a) => ({
                  id: a.id,
                  name: String(a.meta.name ?? '').slice(0, 256),
                }))
                .slice(0, 100),
              summaries: JSON.stringify(
                analyses.map((a) => ({
                  assetId: a.assetId,
                  summary: a.summary,
                })),
              ).slice(0, 10000),
              timeline: {
                tracks: base.tracks.map((t) => ({
                  id: t.id,
                  kind: t.kind,
                  locked: t.locked,
                })),
                clipCount: base.clips.length,
              },
            };
            const messages: Message[] = [
              { role: 'system', content: system },
              {
                role: 'user',
                content: JSON.stringify({ request: row.prompt, media_data }),
              },
            ];
            let proposal: ReturnType<typeof propose> | undefined,
              plan: AgentPlan | undefined,
              lastError = '';
            for (let attempt = 0; attempt < 3; attempt++) {
              controller.signal.throwIfAborted();
              const estimate = Math.ceil(JSON.stringify(messages).length / 4),
                estimateCost =
                  (estimate * inputPrice + maxTokens * outputPrice) / 1e6;
              if (
                usage.inputTokens + usage.outputTokens + estimate + maxTokens >
                  numberEnv('AGENT_RUN_TOKEN_BUDGET', 20000) ||
                usage.costUSD + estimateCost >
                  numberEnv('AGENT_RUN_USD_BUDGET', 2)
              )
                throw new Error('Per-run budget exceeded before provider call');
              const cacheKey = createHash('sha256')
                .update(
                  JSON.stringify({
                    provider: providerName,
                    model: process.env.LLM_MODEL_PLANNER ?? 'offline-v1',
                    messages,
                  }),
                )
                .digest('hex');
              const cached = await store.db
                .collection<{ _id: string; text: string }>('providerCache')
                .findOne({ _id: cacheKey });
              try {
                await emit(
                  row,
                  'planning',
                  `Planning attempt ${attempt + 1}${cached ? ' (cached)' : ''}`,
                  'planning',
                );
                let text: string;
                if (cached) text = cached.text;
                else {
                  const prior = { ...usage };
                  usage = {
                    inputTokens: usage.inputTokens + estimate,
                    outputTokens: usage.outputTokens + maxTokens,
                    costUSD: usage.costUSD + estimateCost,
                    estimated: true,
                  };
                  await rows().updateOne({ id: row.id }, { $set: { usage } });
                  const response = await provider.complete(
                    messages,
                    AbortSignal.any([
                      controller.signal,
                      AbortSignal.timeout(30000),
                    ]),
                  );
                  text = response.text;
                  usage = {
                    inputTokens: prior.inputTokens + response.usage.inputTokens,
                    outputTokens:
                      prior.outputTokens + response.usage.outputTokens,
                    costUSD: prior.costUSD + response.usage.costUSD,
                    estimated: prior.estimated || response.usage.estimated,
                  };
                  await rows().updateOne({ id: row.id }, { $set: { usage } });
                  await store.db
                    .collection<{ _id: string; text: string }>('providerCache')
                    .updateOne(
                      { _id: cacheKey },
                      { $setOnInsert: { text } },
                      { upsert: true },
                    );
                }
                const decision = decisionSchema.parse(JSON.parse(text));
                decision.actions = decision.actions.filter(
                  (action) => !row.options.excludedActions?.includes(action),
                );
                if (!decision.actions.length)
                  throw new Error('All proposed actions were excluded');
                plan = planFor(row.prompt, decision, provider.name);
                await emit(row, 'plan.created', 'Structured plan validated');
                await rows().updateOne({ id: row.id }, { $set: { plan } });
                await emit(
                  row,
                  'generating_ops',
                  'Running deterministic project-scoped tools',
                  'generating_ops',
                );
                proposal = propose(
                  context,
                  decision,
                  numberEnv('AGENT_MAX_OPS', 500),
                );
                await emit(
                  row,
                  'validating',
                  'Schema, bounds, overlaps, locks and constraints validated',
                  'validating',
                );
                break;
              } catch (error) {
                if (controller.signal.aborted) throw error;
                lastError =
                  error instanceof Error ? error.message : String(error);
                await emit(row, 'validation.failed', lastError);
                messages.push({
                  role: 'assistant',
                  content: `Previous attempt failed: ${lastError.slice(0, 2000)}. Repair the Decision JSON only.`,
                });
              }
            }
            controller.signal.throwIfAborted();
            if (!proposal || !plan)
              throw new Error(
                lastError || 'No valid proposal after three attempts',
              );
            const ops = [...previousOps, ...proposal.ops],
              draft = proposal.draft,
              delta = diff(loaded.timeline, draft);
            if (JSON.stringify({ ops, draft }).length > 8 * 1024 ** 2)
              throw new Error('Agent draft exceeds the 8 MB local limit');
            await finish(
              row,
              'draft_ready',
              {
                plan,
                ops,
                draft,
                diff: delta,
                warnings: proposal.warnings,
                ...(proposal.shorts
                  ? {
                      shorts: proposal.shorts.map((short) => ({
                        ...short,
                        id: randomUUID(),
                      })),
                    }
                  : {}),
                ...(proposal.highlights
                  ? { highlights: proposal.highlights }
                  : {}),
                ...(proposal.reference
                  ? { reference: proposal.reference }
                  : {}),
              },
              usage,
            );
            await emit(
              row,
              'preview.ready',
              `${ops.length} operations proposed; nothing committed`,
            );
          } catch (error) {
            if (stopping) {
              await rows().updateOne(
                { id: row.id },
                { $set: { status: 'queued' } },
              );
              return;
            }
            const message =
              error instanceof Error ? error.message : String(error);
            await finish(
              row,
              controller.signal.aborted ? 'canceled' : 'failed',
              { error: message },
              usage,
            );
            await emit(
              row,
              controller.signal.aborted ? 'canceled' : 'error',
              message,
            );
          } finally {
            clearInterval(check);
            controllers.delete(row.id);
          }
        }),
      {
        connection,
        prefix: process.env.QUEUE_PREFIX ?? 'cutline',
        concurrency: 1,
        lockDuration: 60000,
      },
    );
    worker.on('error', (error) => app.log.error(error));
    void recoverAgentJobs(store, queue).catch((error) => app.log.error(error));
  }
  const close = () =>
    (closing ??= (async () => {
      stopping = true;
      for (const controller of controllers.values()) controller.abort();
      await worker?.close();
      await queue?.close();
      connection?.disconnect();
      events?.disconnect();
    })());
  app.addHook('onClose', close);
  if (startOnBoot) start();
  return {
    rows,
    close,
    finish,
    start,
    cancel: (id: string) => controllers.get(id)?.abort(),
    enqueue: async (runId: string) => {
      start();
      await queue!.add('plan', traced({ runId }), {
        jobId: `agent-${runId}`,
        attempts: 1,
      });
    },
  };
}
