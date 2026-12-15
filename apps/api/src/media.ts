import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  uploadInitSchema,
  partRequestSchema,
  ingestStages,
  assetCapabilities,
  assetWarnings,
  type Asset,
} from '@cutline/schema';
import { Storage } from '@cutline/storage';
import { ingestQueue, traced } from '@cutline/queue';
import { ApiError, type TimelineStore } from './persistence';
import type { Config } from './config';
export interface UploadRow {
  _id: string;
  ownerId: string;
  projectId: string;
  key: string;
  storageUploadId: string;
  name: string;
  size: number;
  contentType: string;
  partSize: number;
  status: 'uploading' | 'completing' | 'completed' | 'aborted';
  expiresAt: Date;
  checksums: Record<string, string>;
  completedParts: { number: number; etag: string; size: number }[];
}
type Owner = (request: FastifyRequest) => Promise<string>;
export async function registerMedia(
  app: FastifyInstance,
  store: TimelineStore,
  owner: Owner,
  config: Config,
) {
  const storage = new Storage({ ...process.env, ...config });
  let configured: Promise<void> | undefined,
    queue: ReturnType<typeof ingestQueue> | undefined;
  app.addHook('onClose', async () => {
    if (queue) {
      await queue.close();
      const connection = await queue.client;
      connection.disconnect();
    }
    storage.client.destroy();
  });
  const uploads = () => store.db.collection<UploadRow>('uploads');
  async function upload(request: FastifyRequest) {
    const user = await owner(request),
      { uploadId } = z
        .object({ uploadId: z.string().uuid() })
        .parse(request.params);
    const row = await uploads().findOne({ _id: uploadId, ownerId: user });
    if (!row) throw new ApiError(404, 'Upload not found');
    await store.project(user, row.projectId);
    return row;
  }
  async function asset(request: FastifyRequest) {
    const user = await owner(request),
      { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const item = await store.db
      .collection<Asset>('assets')
      .findOne({ id }, { projection: { _id: 0 } });
    if (!item) throw new ApiError(404, 'Asset not found');
    await store.project(user, item.projectId);
    const stages = (item.meta.stages ?? {}) as Parameters<
      typeof assetWarnings
    >[0];
    return {
      ...item,
      warnings: assetWarnings(stages),
      capabilities: assetCapabilities(item),
    };
  }
  app.post('/projects/:id/uploads', async (request, reply) => {
    const user = await owner(request),
      { id } = z.object({ id: z.string().uuid() }).parse(request.params),
      input = uploadInitSchema.parse(request.body);
    await store.project(user, id);
    const active = await uploads().countDocuments({
      ownerId: user,
      status: { $in: ['uploading', 'completing'] },
    });
    if (active >= 4)
      throw new ApiError(429, 'At most four active uploads are allowed');
    const totals = await uploads()
      .find({ ownerId: user, status: { $ne: 'aborted' } })
      .toArray();
    if (
      totals.reduce((sum, u) => sum + u.size, 0) + input.size >
      100 * 1024 ** 3
    )
      throw new ApiError(413, 'Local user storage quota exceeded (100 GB)');
    configured ??= storage.configure().catch((error) => {
      configured = undefined;
      throw error;
    });
    await configured;
    const uploadId = randomUUID(),
      key = `${user}/${id}/originals/${uploadId}`;
    const storageUploadId = await storage.init(key, input.contentType);
    const row: UploadRow = {
      _id: uploadId,
      ownerId: user,
      projectId: id,
      key,
      storageUploadId,
      ...input,
      partSize: 8 * 1024 ** 2,
      status: 'uploading',
      expiresAt: new Date(Date.now() + 86400000),
      checksums: {},
      completedParts: [],
    };
    await uploads().insertOne(row);
    return reply
      .code(201)
      .send({ uploadId, partSize: row.partSize, expiresAt: row.expiresAt });
  });
  app.get('/uploads/:uploadId', async (request) => {
    const row = await upload(request);
    if (row.status === 'uploading') {
      const parts = await storage.parts(row.key, row.storageUploadId);
      row.completedParts = parts.map((p) => ({
        number: p.PartNumber!,
        etag: p.ETag!,
        size: p.Size!,
      }));
      await uploads().updateOne(
        { _id: row._id },
        { $set: { completedParts: row.completedParts } },
      );
    }
    return {
      uploadId: row._id,
      projectId: row.projectId,
      name: row.name,
      size: row.size,
      status: row.status,
      partSize: row.partSize,
      completedParts: row.completedParts,
      expiresAt: row.expiresAt,
    };
  });
  app.post('/uploads/:uploadId/parts/:n/url', async (request) => {
    const row = await upload(request),
      { n } = z
        .object({ n: z.coerce.number().int().min(1).max(10000) })
        .parse(request.params),
      input = partRequestSchema.parse(request.body);
    if (row.status !== 'uploading' || row.expiresAt < new Date())
      throw new ApiError(409, 'Upload is not active');
    if (n > Math.ceil(row.size / row.partSize))
      throw new ApiError(400, 'Part number exceeds file size');
    await uploads().updateOne(
      { _id: row._id },
      { $set: { [`checksums.${n}`]: input.checksum } },
    );
    return {
      url: await storage.partUrl(
        row.key,
        row.storageUploadId,
        n,
        input.checksum,
      ),
      headers: { 'x-amz-checksum-sha256': input.checksum },
    };
  });
  app.post('/uploads/:uploadId/complete', async (request) => {
    const row = await upload(request);
    if (row.status === 'aborted') throw new ApiError(409, 'Upload was aborted');
    if (row.status !== 'completed') {
      const existing = await storage.head(row.key).catch((error) => {
        if (
          error &&
          typeof error === 'object' &&
          '$metadata' in error &&
          (error.$metadata as { httpStatusCode?: number }).httpStatusCode ===
            404
        )
          return undefined;
        throw error;
      });
      if (!existing) {
        const parts = await storage.parts(row.key, row.storageUploadId),
          count = Math.ceil(row.size / row.partSize);
        if (
          parts.length !== count ||
          parts.some(
            (p, i) =>
              p.PartNumber !== i + 1 ||
              p.Size !== Math.min(row.partSize, row.size - i * row.partSize) ||
              p.ChecksumSHA256 !== row.checksums[String(i + 1)],
          )
        )
          throw new ApiError(
            422,
            'Upload parts or checksums do not match; resend missing/corrupt parts',
          );
        await uploads().updateOne(
          { _id: row._id },
          { $set: { status: 'completing' } },
        );
        await storage.complete(row.key, row.storageUploadId);
      }
      const head = await storage.head(row.key);
      if (head.ContentLength !== row.size)
        throw new ApiError(422, 'Stored file size does not match upload');
      const item: Asset = {
        id: row._id,
        projectId: row.projectId,
        kind: 'video',
        storageKey: row.key,
        durationTicks: 0,
        hasAudio: false,
        status: 'processing',
        source: 'upload',
        checksum: head.ETag ?? '',
        meta: { name: row.name, contentType: row.contentType, stages: {} },
      };
      await store.db
        .collection<Asset>('assets')
        .updateOne({ id: item.id }, { $setOnInsert: item }, { upsert: true });
      await uploads().updateOne(
        { _id: row._id },
        { $set: { status: 'completed' } },
      );
    }
    queue ??= ingestQueue();
    await queue.add(
      'ingest',
      traced({ assetId: row._id, projectId: row.projectId }),
      { jobId: `ingest-${row._id}` },
    );
    return { assetId: row._id, status: 'queued' };
  });
  app.delete('/uploads/:uploadId', async (request, reply) => {
    const row = await upload(request);
    if (row.status === 'completed')
      throw new ApiError(409, 'Completed uploads cannot be aborted');
    if (row.status !== 'aborted') {
      await storage.abort(row.key, row.storageUploadId);
      await uploads().updateOne(
        { _id: row._id },
        { $set: { status: 'aborted' } },
      );
    }
    return reply.code(204).send();
  });
  app.get('/projects/:id/assets', async (request) => {
    const user = await owner(request),
      { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await store.project(user, id);
    const items = await store.db
      .collection<Asset>('assets')
      .find({ projectId: id }, { projection: { _id: 0 } })
      .toArray();
    return items.map((item) => ({
      ...item,
      warnings: assetWarnings(
        (item.meta.stages ?? {}) as Parameters<typeof assetWarnings>[0],
      ),
      capabilities: assetCapabilities(item),
    }));
  });
  app.get('/assets/:id', async (request) => asset(request));
  app.get('/assets/:id/proxy-url', async (request) => {
    const item = await asset(request);
    if (!item.proxyKey) throw new ApiError(409, 'Proxy is not ready');
    return { url: await storage.signed(item.proxyKey) };
  });
  app.get('/assets/:id/derived-urls', async (request) => {
    const item = await asset(request),
      output = (
        item.meta.outputs as Record<string, Record<string, unknown>> | undefined
      )?.waveform;
    return {
      waveform:
        typeof output?.waveformKey === 'string'
          ? await storage.signed(output.waveformKey)
          : null,
      thumbnails:
        typeof output?.thumbnailKey === 'string'
          ? await storage.signed(output.thumbnailKey)
          : null,
    };
  });
  for (const collection of ['transcripts', 'scenes'] as const)
    app.get(
      `/assets/:id/${collection === 'transcripts' ? 'transcript' : 'scenes'}`,
      async (request) => {
        const item = await asset(request);
        return store.db
          .collection(collection)
          .find({ assetId: item.id }, { projection: { _id: 0 } })
          .toArray();
      },
    );
  app.get('/assets/:id/search', async (request) => {
    const item = await asset(request),
      { q } = z.object({ q: z.string().min(1).max(200) }).parse(request.query);
    const transcripts = await store.db
      .collection('transcripts')
      .find({ assetId: item.id }, { projection: { _id: 0 } })
      .toArray();
    return transcripts
      .flatMap((t) =>
        (
          t.words as { text: string; startTicks: number; endTicks: number }[]
        ).filter((w) => w.text.toLowerCase().includes(q.toLowerCase())),
      )
      .slice(0, 100);
  });
  app.post('/assets/:id/retry', async (request) => {
    const item = await asset(request);
    queue ??= ingestQueue();
    let retried = 0;
    for (const stage of ingestStages) {
      const previous = await queue.getJob(`ingest-${item.id}-${stage}`);
      if (previous && (await previous.getState()) === 'failed') {
        await previous.retry();
        retried++;
      }
    }
    if (!retried)
      throw new ApiError(409, 'Only failed indexing stages can be retried');
    return { assetId: item.id, status: 'queued' };
  });
  app.post('/assets/:id/stages/:stage/retry', async (request) => {
    const item = await asset(request),
      { stage } = z
        .object({ stage: z.enum(ingestStages) })
        .parse(request.params),
      states = (item.meta.stages ?? {}) as Record<string, { status: string }>;
    if (states[stage]?.status !== 'failed')
      throw new ApiError(409, `Stage ${stage} is not failed`);
    queue ??= ingestQueue();
    const jobId = `ingest-${item.id}-${stage}`;
    const previous = await queue.getJob(jobId);
    if (previous) {
      const state = await previous.getState();
      if (state === 'failed') await previous.retry();
      else if (state === 'completed') {
        await previous.remove();
        await queue.add(
          stage,
          traced({ assetId: item.id, projectId: item.projectId, stage }),
          { jobId },
        );
      } else throw new ApiError(409, `Stage ${stage} is already ${state}`);
    } else {
      await queue.add(
        stage,
        traced({ assetId: item.id, projectId: item.projectId, stage }),
        { jobId },
      );
    }
    await store.db
      .collection('assets')
      .updateOne(
        { id: item.id },
        { $set: { [`meta.stages.${stage}`]: { status: 'pending' } } },
      );
    return { assetId: item.id, stage, status: 'queued' };
  });
  app.post('/assets/:id/reanalyze', async (request) => {
    const item = await asset(request);
    if (!['ready', 'failed'].includes(item.status))
      throw new ApiError(409, 'Wait for indexing to finish before reanalyzing');
    queue ??= ingestQueue();
    const stages = [
      'transcript',
      'diarization',
      'vision',
      'embeddings',
      'summaries',
    ] as const;
    for (const stage of stages) {
      const job = await queue.getJob(`ingest-${item.id}-${stage}`);
      if (
        job &&
        ['active', 'waiting', 'delayed'].includes(await job.getState())
      )
        throw new ApiError(409, 'Analysis is already queued or running');
    }
    for (const stage of stages) {
      const job = await queue.getJob(`ingest-${item.id}-${stage}`);
      if (job) await job.remove();
    }
    await store.db.collection('assets').updateOne(
      { id: item.id },
      {
        $set: {
          status: 'processing',
          ...Object.fromEntries(
            stages.map((stage) => [
              `meta.stages.${stage}`,
              { status: 'pending' },
            ]),
          ),
        },
      },
    );
    await queue.add(
      'schedule',
      traced({ assetId: item.id, projectId: item.projectId }),
      { jobId: `reanalyze-${item.id}-${randomUUID()}` },
    );
    return { assetId: item.id, status: 'queued' };
  });
}
