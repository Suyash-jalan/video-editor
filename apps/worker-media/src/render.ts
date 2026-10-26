import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'bullmq';
import type { Db } from 'mongodb';
import type { createLogger } from '@cutline/observability';
import type { Redis } from 'ioredis';
import type { Asset } from '@cutline/schema';
import { videoArgs, audioArgs, ass } from '@cutline/render-graph';
import { redisConnection, publish, type RenderJob } from '@cutline/queue';
import type { Storage } from '@cutline/storage';
import type { RenderRow } from '../../api/src/renders';
import { run } from './process';
import { inJobTrace } from '@cutline/observability';
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
async function exists(storage: Storage, key: string) {
  try {
    await storage.head(key);
    return true;
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      '$metadata' in error &&
      (error.$metadata as { httpStatusCode?: number }).httpStatusCode === 404
    )
      return false;
    throw error;
  }
}
export function startRenderWorker(
  db: Db,
  storage: Storage,
  events: Redis,
  log: Pick<ReturnType<typeof createLogger>, 'error' | 'info'>,
) {
  const connection = redisConnection();
  const worker = new Worker<RenderJob>(
    'cutline-render',
    async (job) =>
      inJobTrace(`render.${job.data.kind}`, job.data.traceContext, async () => {
        const jobStarted = Date.now();
        const row = await db
          .collection<RenderRow>('renders')
          .findOne({ id: job.data.renderId });
        if (!row) throw new Error('Render record missing');
        if (row.status === 'canceled' || row.status === 'done') return;
        const project = await db.collection('projects').findOne({
          id: row.projectId,
          ownerId: row.ownerId,
          deleted: { $ne: true },
        });
        if (!project) throw new Error('Project unavailable');
        const directory = await mkdtemp(join(tmpdir(), 'cutline-render-')),
          controller = new AbortController();
        const cancellation = setInterval(() => {
          void db
            .collection<RenderRow>('renders')
            .findOne({ id: row.id }, { projection: { status: 1 } })
            .then((r) => {
              if (r?.status === 'canceled') controller.abort();
            })
            .catch((error) =>
              log.error({ err: error }, 'Cancellation poll failed'),
            );
        }, 500);
        const command = (args: string[], cwd = directory) =>
          run(process.env.FFMPEG_PATH ?? 'ffmpeg', args, {
            cwd,
            signal: controller.signal,
          });
        try {
          await db
            .collection<RenderRow>('renders')
            .updateOne(
              { id: row.id, status: { $nin: ['canceled', 'done'] } },
              { $set: { status: 'running' } },
            );
          const assets = await db
            .collection<Asset>('assets')
            .find({ projectId: row.projectId }, { projection: { _id: 0 } })
            .toArray();
          const paths: Record<string, string> = {};
          async function download(ids: string[]) {
            for (const id of new Set(ids)) {
              const asset = assets.find((a) => a.id === id);
              if (!asset) throw new Error('Original asset missing');
              const path = join(directory, `asset-${hash(id).slice(0, 24)}`);
              await storage.download(asset.storageKey, path);
              paths[id] = path;
            }
          }
          if (job.data.kind === 'segment') {
            const segment = row.plan.segments[job.data.index!];
            if (!segment) throw new Error('Segment index missing');
            const key = `${row.ownerId}/cache/video/${hash(segment.fingerprint)}.mp4`,
              cached = await exists(storage, key);
            if (!cached) {
              await download(segment.clips.map((c) => c.clip.assetId));
              await writeFile(
                join(directory, 'captions.ass'),
                ass(
                  segment.captions,
                  segment.startTicks,
                  segment.endTicks,
                  row.plan.width,
                  row.plan.height,
                ),
              );
              await command(
                videoArgs(
                  row.plan,
                  segment,
                  paths,
                  'video.mp4',
                  segment.captions.length > 0,
                ),
              );
              controller.signal.throwIfAborted();
              await storage.putFile(
                key,
                join(directory, 'video.mp4'),
                'video/mp4',
              );
            }
            await db.collection<RenderRow>('renders').updateOne(
              { id: row.id, status: { $ne: 'canceled' } },
              {
                $set: {
                  [`segments.${segment.index}`]: {
                    status: 'done',
                    cached,
                    key,
                    elapsedMs: Date.now() - jobStarted,
                    queueWaitMs: Math.max(
                      0,
                      (job.processedOn ?? jobStarted) - job.timestamp,
                    ),
                  },
                },
              },
            );
            const current = await db
              .collection<RenderRow>('renders')
              .findOne({ id: row.id });
            if (!current) throw new Error('Render disappeared');
            const completed = current.segments.reduce(
                (sum, s, i) =>
                  sum +
                  (s.status === 'done'
                    ? current.plan.segments[i]!.endTicks -
                      current.plan.segments[i]!.startTicks
                    : 0),
                0,
              ),
              pct = Math.round(
                (completed / (row.plan.endTicks - row.plan.startTicks)) * 90,
              );
            await db
              .collection<RenderRow>('renders')
              .updateOne({ id: row.id }, { $max: { pct } });
            await publish(events, {
              projectId: row.projectId,
              type: 'render.progress',
              payload: {
                renderId: row.id,
                pct,
                segmentsDone: current.segments.filter(
                  (s) => s.status === 'done',
                ).length,
                total: current.segments.length,
                etag: key,
                cached,
              },
            });
          } else if (job.data.kind === 'audio') {
            const key = `${row.ownerId}/${row.projectId}/renders/${row.id}/audio.m4a`;
            if (!(await exists(storage, key))) {
              await download(
                row.plan.timeline.clips
                  .filter(
                    (c) => assets.find((a) => a.id === c.assetId)?.hasAudio,
                  )
                  .map((c) => c.assetId),
              );
              await command(audioArgs(row.plan, assets, paths, 'audio.m4a'));
              controller.signal.throwIfAborted();
              await storage.putFile(
                key,
                join(directory, 'audio.m4a'),
                'audio/mp4',
              );
            }
            await db
              .collection<RenderRow>('renders')
              .updateOne(
                { id: row.id, status: { $ne: 'canceled' } },
                { $set: { audioKey: key } },
              );
          } else {
            if (
              row.segments.some((segment) => segment.status !== 'done') ||
              !row.audioKey
            )
              throw new Error('Render children did not finish');
            await mkdir(join(directory, 'segments'));
            for (const [index, segment] of row.segments.entries())
              await storage.download(
                segment.key,
                join(directory, 'segments', `${index}.mp4`),
              );
            await storage.download(row.audioKey, join(directory, 'audio.m4a'));
            await writeFile(
              join(directory, 'concat.txt'),
              row.segments
                .map((_s, i) => `file 'segments/${i}.mp4'`)
                .join('\n') + '\n',
            );
            await command([
              '-hide_banner',
              '-nostdin',
              '-y',
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              'concat.txt',
              '-c',
              'copy',
              '-an',
              'joined.mp4',
            ]);
            await command([
              '-hide_banner',
              '-nostdin',
              '-y',
              '-i',
              'joined.mp4',
              '-i',
              'audio.m4a',
              '-map',
              '0:v:0',
              '-map',
              '1:a:0',
              '-c',
              'copy',
              '-t',
              String((row.plan.endTicks - row.plan.startTicks) / 705600000),
              '-movflags',
              '+faststart',
              'output.mp4',
            ]);
            controller.signal.throwIfAborted();
            const key = `${row.ownerId}/${row.projectId}/renders/${row.id}/output.mp4`;
            await storage.putFile(
              key,
              join(directory, 'output.mp4'),
              'video/mp4',
            );
            const result = await db
              .collection<RenderRow>('renders')
              .updateOne(
                { id: row.id, status: { $ne: 'canceled' } },
                { $set: { status: 'done', pct: 100, outputKey: key } },
              );
            if (result.modifiedCount)
              await publish(events, {
                projectId: row.projectId,
                type: 'render.done',
                payload: { renderId: row.id, outputKey: key },
              });
          }
        } catch (error) {
          const latest = await db
            .collection<RenderRow>('renders')
            .findOne({ id: row.id });
          if (latest?.status === 'canceled') return;
          throw error;
        } finally {
          clearInterval(cancellation);
          await rm(directory, { recursive: true, force: true });
        }
      }),
    {
      connection,
      prefix: process.env.QUEUE_PREFIX ?? 'cutline',
      concurrency: Number(process.env.RENDER_CONCURRENCY ?? 2),
      lockDuration: 60000,
    },
  );
  worker.on('failed', (job, error) => {
    log.error({ err: error, jobId: job?.id }, 'Render job failed');
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1))
      void (async () => {
        await db
          .collection<RenderRow>('renders')
          .updateOne(
            { id: job.data.renderId, status: { $ne: 'canceled' } },
            { $set: { status: 'failed', error: error.message } },
          );
        const row = await db
          .collection<RenderRow>('renders')
          .findOne({ id: job.data.renderId });
        if (row)
          await publish(events, {
            projectId: row.projectId,
            type: 'render.failed',
            payload: { renderId: row.id, error: error.message },
          });
      })().catch((e) =>
        log.error({ err: e }, 'Render failure persistence failed'),
      );
  });
  return {
    close: async () => {
      await worker.close();
      connection.disconnect();
    },
  };
}
