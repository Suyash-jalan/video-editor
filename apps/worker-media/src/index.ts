import { Worker } from 'bullmq';
import { MongoClient } from 'mongodb';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ingestStages, type Asset } from '@cutline/schema';
import { Storage } from '@cutline/storage';
import {
  publish,
  redisConnection,
  ingestQueue,
  dependencies,
  traced,
  type IngestJob,
} from '@cutline/queue';
import {
  createLogger,
  configureTracing,
  inJobTrace,
  shutdownTracing,
} from '@cutline/observability';
import { executeStage } from './stages';
import { maintain } from './maintenance';
import { startRenderWorker } from './render';
await configureTracing('cutline-worker-media');
const log = createLogger('worker-media', process.env.LOG_LEVEL ?? 'info');
const mongo = new MongoClient(
  process.env.MONGO_URL ??
    'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
);
await mongo.connect();
const db = mongo.db(),
  storage = new Storage(),
  connection = redisConnection(),
  events = redisConnection(),
  queue = ingestQueue();
const renders = startRenderWorker(db, storage, events, log);
const get = async (id: string) => {
  const asset = await db
    .collection<Asset>('assets')
    .findOne({ id }, { projection: { _id: 0 } });
  if (!asset) throw new Error('Asset not found');
  return asset;
};
async function schedule(asset: Asset) {
  const states = (asset.meta.stages ?? {}) as Record<
    string,
    { status: string }
  >;
  if (ingestStages.every((stage) => states[stage]?.status === 'done')) {
    await db
      .collection('assets')
      .updateOne({ id: asset.id }, { $set: { status: 'ready' } });
    await publish(events, {
      projectId: asset.projectId,
      type: 'ingest.done',
      payload: { assetId: asset.id },
    });
    return;
  }
  if (ingestStages.some((stage) => states[stage]?.status === 'failed'))
    await db
      .collection('assets')
      .updateOne({ id: asset.id }, { $set: { status: 'failed' } });
  for (const stage of ingestStages) {
    if (states[stage]?.status === 'done' || states[stage]?.status === 'failed')
      continue;
    if (dependencies[stage].every((dep) => states[dep]?.status === 'done'))
      await queue.add(
        stage,
        traced({ assetId: asset.id, projectId: asset.projectId, stage }),
        { jobId: `ingest-${asset.id}-${stage}` },
      );
  }
}
let maintaining = false;
const maintenance = setInterval(() => {
  if (maintaining) return;
  maintaining = true;
  void maintain(db, storage)
    .catch((error) =>
      log.error(
        { err: error },
        'Maintenance failed; durable records will retry',
      ),
    )
    .finally(() => {
      maintaining = false;
    });
}, 60000);
maintenance.unref();
const worker = new Worker<IngestJob>(
  'cutline-ingest',
  async (job) =>
    inJobTrace(
      `ingest.${job.data.stage ?? 'schedule'}`,
      job.data.traceContext,
      async () => {
        const asset = await get(job.data.assetId);
        if (
          !(await db
            .collection('projects')
            .findOne({ id: asset.projectId, deleted: { $ne: true } }))
        )
          throw new Error('Project deleted');
        const stage = job.data.stage;
        if (!stage) return schedule(asset);
        const states = (asset.meta.stages ?? {}) as Record<
          string,
          { status: string }
        >;
        if (states[stage]?.status === 'done') return schedule(asset);
        const directory = await mkdtemp(join(tmpdir(), 'cutline-ingest-')),
          started = Date.now();
        await db.collection('assets').updateOne(
          { id: asset.id },
          {
            $set: {
              status: 'ingesting',
              [`meta.stages.${stage}`]: { status: 'running' },
            },
          },
        );
        const pct = () =>
          Math.round(
            (ingestStages.filter((name) => states[name]?.status === 'done')
              .length /
              ingestStages.length) *
              100,
          );
        try {
          if (
            [
              'probe',
              'proxy',
              'audio',
              'waveform',
              'scenes',
              'silences',
            ].includes(stage)
          )
            await storage.download(
              asset.storageKey,
              join(directory, 'original'),
            );
          await publish(events, {
            projectId: asset.projectId,
            type: 'ingest.stage',
            payload: { assetId: asset.id, stage, pct: pct() },
          });
          const output = await executeStage(
            stage,
            asset,
            directory,
            db,
            storage,
          );
          await db.collection('assets').updateOne(
            { id: asset.id },
            {
              $set: {
                [`meta.stages.${stage}`]: {
                  status: 'done',
                  elapsedMs: Date.now() - started,
                },
                [`meta.outputs.${stage}`]: output,
              },
            },
          );
          await schedule(await get(asset.id));
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Unknown stage failure';
          await db.collection('assets').updateOne(
            { id: asset.id },
            {
              $set: {
                status: 'failed',
                [`meta.stages.${stage}`]: {
                  status: 'failed',
                  error: message,
                  elapsedMs: Date.now() - started,
                },
              },
            },
          );
          await publish(events, {
            projectId: asset.projectId,
            type: 'ingest.stage',
            payload: { assetId: asset.id, stage, error: message, pct: pct() },
          });
          throw error;
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      },
    ),
  {
    prefix: process.env.QUEUE_PREFIX ?? 'cutline',
    connection,
    concurrency: Number(process.env.MEDIA_CONCURRENCY ?? 2),
    lockDuration: 60000,
  },
);
worker.on('failed', (job, error) =>
  log.error(
    { jobId: job?.id, err: error },
    'Indexing stage failed; completed outputs are preserved',
  ),
);
worker.on('completed', (job) =>
  log.info({ jobId: job.id }, 'Indexing job completed'),
);
// TODO(phase-7): Distribute ten-minute ASR windows as independent BullMQ children for long-footage scaling; Python currently uses two local threads.
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    void (async () => {
      clearInterval(maintenance);
      await worker.close();
      await renders.close();
      await queue.close();
      (await queue.client).disconnect();
      connection.disconnect();
      events.disconnect();
      storage.client.destroy();
      await mongo.close();
      await shutdownTracing();
      process.exit(0);
    })();
  });
