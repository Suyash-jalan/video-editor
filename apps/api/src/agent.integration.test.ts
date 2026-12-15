import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Queue } from 'bullmq';
import { redisConnection } from '@cutline/queue';
import { evaluationContext } from '../../../packages/agent/src/eval-fixtures';
import { buildApp } from './app';
import { configSchema } from './config';
import { TimelineStore } from './persistence';
import type { AgentRow } from './agent-types';
import { makeShorts } from '@cutline/agent';
describe.skipIf(process.env.RUN_AGENT_INTEGRATION !== '1')(
  'real asynchronous agent draft/commit workflow',
  () => {
    const database = `cutline_agent_test_${randomUUID().replaceAll('-', '')}`,
      store = new TimelineStore(
        process.env.MONGO_URL ??
          'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
        database,
      );
    let app: Awaited<ReturnType<typeof buildApp>>,
      cookie = '',
      csrf = '',
      projectId = '';
    const headers = () => ({ cookie, 'x-csrf-token': csrf });
    beforeAll(async () => {
      process.env.QUEUE_PREFIX = database;
      await store.ready();
      app = await buildApp({
        config: configSchema.parse({ LOG_LEVEL: 'error' }),
        store,
      });
      const auth = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          email: `${database}@example.test`,
          password: 'synthetic test password',
        },
      });
      cookie = auth.headers['set-cookie']!.toString().split(';')[0]!;
      csrf = auth.json().csrf;
      const project = await app.inject({
        method: 'POST',
        url: '/projects',
        headers: headers(),
        payload: { name: 'Synthetic agent evaluation' },
      });
      projectId = project.json().id;
      const context = evaluationContext();
      await store.db
        .collection('assets')
        .insertMany(context.assets.map((a) => ({ ...a, projectId })));
      await store.db
        .collection('transcripts')
        .insertMany(context.transcripts.map((t) => ({ ...t, projectId })));
      await store.db
        .collection('analysis')
        .insertMany(context.analyses.map((a) => ({ ...a, projectId })));
      const response = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/ops`,
        headers: headers(),
        payload: {
          baseSeq: 0,
          groupId: 'initial',
          ops: [
            { type: 'addTrack', track: context.timeline.tracks[0] },
            { type: 'insertClip', clip: context.timeline.clips[0] },
          ],
        },
      });
      expect(response.statusCode, response.body).toBe(200);
    }, 30000);
    afterAll(async () => {
      await app?.close();
      const connection = redisConnection(),
        queue = new Queue('cutline-agent', { prefix: database, connection });
      await queue.obliterate({ force: true });
      await queue.close();
      connection.disconnect();
      if (database.startsWith('cutline_agent_test_'))
        await store.db.dropDatabase();
      await store.close();
      delete process.env.QUEUE_PREFIX;
    });
    async function start(prompt: string) {
      const response = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/agent/runs`,
        headers: headers(),
        payload: { prompt },
      });
      expect(response.statusCode, response.body).toBe(202);
      return response.json().runId as string;
    }
    async function wait(id: string, status = 'draft_ready') {
      const deadline = Date.now() + 15000;
      let row = await store.db
        .collection<AgentRow>('agentRuns')
        .findOne({ id });
      while (
        Date.now() < deadline &&
        (!['draft_ready', 'failed', 'canceled'].includes(row?.status ?? '') ||
          row?.reservedTokens)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        row = await store.db.collection<AgentRow>('agentRuns').findOne({ id });
      }
      expect(row?.status, row?.error).toBe(status);
      return row!;
    }
    it('proposes a validated draft without committing, then rejects it without history changes', async () => {
      const row = await wait(await start('Tighten the first 15 seconds'));
      expect(row.ops!.length).toBeGreaterThan(0);
      expect(row.diff!.durationDeltaTicks).toBeLessThan(0);
      expect(row.provider).toBe('mock');
      expect(
        await store.db.collection('opLog').countDocuments({ projectId }),
      ).toBe(1);
      const rejected = await app.inject({
        method: 'POST',
        url: `/agent/runs/${row.id}/reject`,
        headers: headers(),
      });
      expect(rejected.statusCode).toBe(200);
      expect(
        await store.db.collection('opLog').countDocuments({ projectId }),
      ).toBe(1);
    });
    it('commits all operations once and undoes/redoes the whole action as one group', async () => {
      const before = (
        await app.inject({
          url: `/projects/${projectId}/timeline`,
          headers: headers(),
        })
      ).json().timeline;
      const row = await wait(await start('Remove repeated takes'));
      const committed = await app.inject({
        method: 'POST',
        url: `/agent/runs/${row.id}/commit`,
        headers: headers(),
      });
      expect(committed.statusCode, committed.body).toBe(200);
      expect(committed.json().seq).toBe(2);
      const log = await store.db
        .collection('opLog')
        .findOne({ projectId, seq: 2 });
      expect(log!.actor).toBe('agent');
      expect(log!.agentRunId).toBe(row.id);
      const undo = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/undo`,
        headers: headers(),
        payload: { baseSeq: 2, groupId: 'undo-agent' },
      });
      expect({ ...undo.json().timeline, version: before.version }).toEqual(
        before,
      );
      const redo = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/redo`,
        headers: headers(),
        payload: { baseSeq: 3, groupId: 'redo-agent' },
      });
      expect(redo.statusCode).toBe(200);
      expect(redo.json().timeline.clips).toEqual(row.draft!.clips);
      const repeat = await app.inject({
        method: 'POST',
        url: `/agent/runs/${row.id}/commit`,
        headers: headers(),
      });
      expect(repeat.statusCode).toBe(200);
      expect(
        await store.db.collection('opLog').countDocuments({ projectId }),
      ).toBe(4);
    });
    it('saves Shorts independently and supports idempotency, isolation, and whole-project undo', async () => {
      const row = await wait(await start('Add captions')),
        context = evaluationContext();
      context.assets[0]!.durationTicks = 90 * 705600000;
      context.timeline.clips[0]!.outTicks = 90 * 705600000;
      await store.db
        .collection('assets')
        .updateOne(
          { projectId, id: context.assets[0]!.id },
          { $set: { durationTicks: 90 * 705600000 } },
        );
      const shorts = makeShorts(context).map((short) => ({
        ...short,
        id: randomUUID(),
      }));
      await store.db
        .collection<AgentRow>('agentRuns')
        .updateOne({ id: row.id }, { $set: { shorts } });
      const endpoint = `/agent/runs/${row.id}/shorts/${shorts[0]!.id}/commit`;
      const saved = await app.inject({
        method: 'POST',
        url: endpoint,
        headers: headers(),
      });
      expect(saved.statusCode, saved.body).toBe(200);
      const shortId = saved.json().projectId;
      expect(
        (
          await app.inject({
            method: 'POST',
            url: endpoint,
            headers: headers(),
          })
        ).json().projectId,
      ).toBe(shortId);
      const loaded = await store.load(row.ownerId, shortId);
      expect(loaded.timeline.clips.length).toBeGreaterThan(0);
      expect(loaded.timeline.settings.height).toBe(1920);
      const clonedId = loaded.timeline.clips[0]!.assetId;
      expect(clonedId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(
        (await app.inject({ url: `/assets/${clonedId}`, headers: headers() }))
          .statusCode,
      ).toBe(200);
      expect(
        (await store.db.collection('assets').findOne({ projectId: shortId }))!
          .storageKey,
      ).toBe(context.assets[0]!.storageKey);
      await store.append(
        row.ownerId,
        shortId,
        { baseSeq: 1, groupId: 'undo-short', ops: [] },
        'undo',
      );
      expect((await store.load(row.ownerId, shortId)).timeline.clips).toEqual(
        [],
      );
      await store.append(
        row.ownerId,
        shortId,
        { baseSeq: 2, groupId: 'redo-short', ops: [] },
        'redo',
      );
      expect((await store.load(row.ownerId, shortId)).timeline.clips).toEqual(
        loaded.timeline.clips,
      );
      const rejected = await app.inject({
        method: 'POST',
        url: `/agent/runs/${row.id}/shorts/${shorts[1]!.id}/reject`,
        headers: headers(),
      });
      expect(rejected.json().status).toBe('rejected');
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/agent/runs/${row.id}/shorts/${shorts[1]!.id}/commit`,
            headers: headers(),
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (await store.db
          .collection<AgentRow>('agentRuns')
          .findOne({ id: row.id }))!.shorts![2]!.status,
      ).toBe('draft');
    });
    it('reports unsupported offline edits once without changing the timeline', async () => { 
      const before = await store.db
        .collection('projects')
        .findOne({ id: projectId });
      const row = await wait(
        await start(
          'add the backgroud effect in this video along with colours',
        ),
        'failed',
      );
      expect(row.error).toContain('Background effects');
      expect(row.error).not.toContain('too_small');
      expect(
        row.events.filter((event) => event.type === 'planning'),
      ).toHaveLength(1);
      expect(row.reservedTokens).toBe(0);
      expect(
        (await store.db.collection('projects').findOne({ id: projectId }))!
          .headVersion,
      ).toBe(before!.headVersion);
    },20000);
    it('halts before a provider call when the run budget is insufficient and releases reservations', async () => {
      const old = process.env.AGENT_RUN_TOKEN_BUDGET;
      process.env.AGENT_RUN_TOKEN_BUDGET = '1';
      try {
        const row = await wait(await start('Add captions'), 'failed');
        expect(row.error).toContain('budget exceeded');
        expect(row.usage.inputTokens).toBe(0);
        expect(row.reservedTokens).toBe(0);
      } finally {
        if (old === undefined) delete process.env.AGENT_RUN_TOKEN_BUDGET;
        else process.env.AGENT_RUN_TOKEN_BUDGET = old;
      }
    });
    it('rejects project budget overruns and cancels queued work without committing', async () => {
      const old = process.env.AGENT_PROJECT_TOKEN_BUDGET;
      process.env.AGENT_PROJECT_TOKEN_BUDGET = '0';
      try {
        expect(
          (
            await app.inject({
              method: 'POST',
              url: `/projects/${projectId}/agent/runs`,
              headers: headers(),
              payload: { prompt: 'Add captions' },
            })
          ).statusCode,
        ).toBe(429);
      } finally {
        if (old === undefined) delete process.env.AGENT_PROJECT_TOKEN_BUDGET;
        else process.env.AGENT_PROJECT_TOKEN_BUDGET = old;
      }
      const id = await start('Add captions');
      const canceled = await app.inject({
        method: 'POST',
        url: `/agent/runs/${id}/cancel`,
        headers: headers(),
      });

      expect(canceled.statusCode).toBe(200);
      const row = await wait(id, 'canceled');
      expect(row.reservedTokens).toBe(0);
    });
    it('resumes an interrupted planner after a graceful API restart', async () => {
      const names = [
        'LLM_PROVIDER',
        'LLM_BASE_URL',
        'LLM_MODEL_PLANNER',
        'LLM_INPUT_PRICE_PER_MILLION',
        'LLM_OUTPUT_PRICE_PER_MILLION',
        'LLM_API_KEY',
      ] as const;
      const old = Object.fromEntries(
        names.map((key) => [key, process.env[key]]),
      );
      let requests = 0;
      const timers: ReturnType<typeof setTimeout>[] = [];
      const server = createServer((request, response) => {
        request.resume();
        requests++;
        const timer = setTimeout(
          () => {
            if (!response.destroyed) {
              response.writeHead(200, { 'content-type': 'application/json' });
              response.end(
                JSON.stringify({
                  choices: [
                    {
                      message: {
                        content: JSON.stringify({
                          actions: ['captions'],
                          hookSeconds: 15,
                          count: 3,
                          aspect: 'original',
                        }),
                      },
                    },
                  ],
                  usage: { prompt_tokens: 10, completion_tokens: 10 },
                }),
              );
            }
          },
          requests === 1 ? 10000 : 20,
        );
        timer.unref();
        timers.push(timer);
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Test provider address missing');
      Object.assign(process.env, {
        LLM_PROVIDER: 'compatible',
        LLM_BASE_URL: `http://127.0.0.1:${address.port}/v1`,
        LLM_MODEL_PLANNER: 'synthetic-test-provider',
        LLM_INPUT_PRICE_PER_MILLION: '0',
        LLM_OUTPUT_PRICE_PER_MILLION: '0',
        LLM_API_KEY: '',
      });
      try {
        const id = await start('Generate subtitles'),
          deadline = Date.now() + 10000;
        while (requests === 0 && Date.now() < deadline)
          await new Promise((resolve) => setTimeout(resolve, 25));
        expect(requests).toBeGreaterThan(0);
        await app.close();
        expect(
          (await store.db.collection<AgentRow>('agentRuns').findOne({ id }))!
            .status,
        ).toBe('queued');
        app = await buildApp({
          config: configSchema.parse({ LOG_LEVEL: 'error' }),
          store,
          backgroundWorkers: true,
        });
        const row = await wait(id);
        expect(row.draft!.captions.length).toBeGreaterThan(0);
        expect(requests).toBeGreaterThanOrEqual(2);
        expect(row.reservedTokens).toBe(0);
      } finally {
        for (const timer of timers) clearTimeout(timer);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        for (const name of names) {
          if (old[name] === undefined) delete process.env[name];
          else process.env[name] = old[name];
        }
      }
    }, 30000);
  },
);
