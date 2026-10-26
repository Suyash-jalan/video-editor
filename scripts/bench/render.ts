import { randomUUID, createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile, mkdir, writeFile, appendFile } from 'node:fs/promises';
import { cpus, totalmem, platform } from 'node:os';
import { TimelineStore } from '../../apps/api/src/persistence';
import type { RenderRow } from '../../apps/api/src/renders';
import { Storage } from '../../packages/storage/src/index';
import {
  renderQueue,
  renderFlow,
  type RenderJob,
} from '../../packages/queue/src/index';
import { emptyTimeline, type Asset } from '../../packages/schema/src/index';
import { compile } from '../../packages/render-graph/src/index';
const key = `benchmark-${randomUUID()}`,
  url = new URL(
    process.env.MONGO_URL ??
      'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
  );
url.pathname = `/${key}`;
process.env.QUEUE_PREFIX = key;
const store = new TimelineStore(url.toString()),
  storage = new Storage(),
  queue = renderQueue(),
  flow = renderFlow(),
  objectKeys = new Set<string>(),
  children: ChildProcess[] = [];
await store.ready();
const source = await readFile('fixtures/generated/foundation.mp4'),
  sourceKey = `${key}/original.mp4`;
await storage.put(sourceKey, source, 'video/mp4');
objectKeys.add(sourceKey);
const results: {
  workers: number;
  elapsedMs: number;
  queueWaitMs: number[];
  segmentMs: number[];
}[] = [];
const quantile = (values: number[], q: number) =>
  [...values].sort((a, b) => a - b)[
    Math.min(values.length - 1, Math.floor(values.length * q))
  ] ?? 0;
async function workers(count: number) {
  await Promise.all(
    children.splice(0).map(
      (child) =>
        new Promise<void>((resolve) => {
          child.once('exit', () => resolve());
          child.send('stop');
        }),
    ),
  );
  await Promise.all(
    Array.from(
      { length: count },
      () =>
        new Promise<void>((resolve, reject) => {
          const child = spawn(
            process.execPath,
            ['--import', 'tsx', 'scripts/bench/render-worker.ts'],
            {
              env: {
                ...process.env,
                MONGO_URL: url.toString(),
                RENDER_CONCURRENCY: '1',
              },
              stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
              windowsHide: true,
            },
          );
          children.push(child);
          child.once('error', reject);
          child.once('message', () => resolve());
          child.once('exit', (code) => {
            if (code) reject(new Error(`Worker exited ${code}`));
          });
        }),
    ),
  );
}
try {
  for (const count of [1, 2, 4, 8]) {
    await workers(count);
    const ownerId = `${key}-${count}`,
      project = await store.create(ownerId, `Cold render ${count}`),
      timeline = emptyTimeline(project.id),
      asset: Asset = {
        id: randomUUID(),
        projectId: project.id,
        kind: 'video',
        storageKey: sourceKey,
        durationTicks: 6 * 705600000,
        hasAudio: true,
        status: 'ready',
        source: 'generated',
        checksum: createHash('sha256').update(source).digest('hex'),
        meta: {},
      };
    timeline.tracks = [
      {
        id: 'video',
        name: 'Video',
        kind: 'video',
        order: 0,
        locked: false,
        muted: false,
        gainDb: 0,
      },
    ];
    timeline.clips = Array.from({ length: 12 }, (_, i) => ({
      id: `clip-${i}`,
      trackId: 'video',
      assetId: asset.id,
      startTicks: i * 5 * 705600000,
      inTicks: 0,
      outTicks: 5 * 705600000,
      speed: 1,
      volumeDb: 0,
      fades: { inTicks: 0, outTicks: 0 },
      transform: { x: 0, y: 0, scale: 1, rotation: 0 },
      effects: [],
      meta: { origin: 'user' as const },
    }));
    await store.db.collection('assets').insertOne({ ...asset });
    const plan = compile(timeline, [asset], 'draft-540p'),
      id = randomUUID(),
      row: RenderRow = {
        _id: id,
        id,
        ownerId,
        projectId: project.id,
        seq: 0,
        status: 'queued',
        preset: 'draft-540p',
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
    const started = performance.now();
    await flow.add({
      name: 'finalize',
      queueName: 'cutline-render',
      data: { renderId: id, kind: 'finalize' } satisfies RenderJob,
      opts: { jobId: `${id}-parent` },
      children: [
        ...plan.segments.map((segment) => ({
          name: 'segment',
          queueName: 'cutline-render',
          data: {
            renderId: id,
            kind: 'segment',
            index: segment.index,
          } satisfies RenderJob,
          opts: { jobId: `${id}-${segment.index}`, failParentOnFailure: true },
        })),
        {
          name: 'audio',
          queueName: 'cutline-render',
          data: { renderId: id, kind: 'audio' } satisfies RenderJob,
          opts: { jobId: `${id}-audio`, failParentOnFailure: true },
        },
      ],
    });
    let done: RenderRow | null = null;
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline) {
      done = await store.db.collection<RenderRow>('renders').findOne({ id });
      if (done?.status === 'done') break;
      if (done?.status === 'failed') throw new Error(done.error);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (done?.status !== 'done') throw new Error('Benchmark render timed out');
    const elapsedMs = performance.now() - started,
      jobs = (await queue.getJobs(['completed'])).filter(
        (job) => job.data.renderId === id && job.data.kind === 'segment',
      );
    const result = {
      workers: count,
      elapsedMs,
      queueWaitMs: jobs.map((job) => job.processedOn! - job.timestamp),
      segmentMs: jobs.map((job) => job.finishedOn! - job.processedOn!),
    };
    results.push(result);
    console.log(JSON.stringify(result));
    for (const segment of done.segments) objectKeys.add(segment.key);
    if (done.audioKey) objectKeys.add(done.audioKey);
    if (done.outputKey) objectKeys.add(done.outputKey);
  }
  await mkdir('.local/bench', { recursive: true });
  const report = {
    date: new Date().toISOString(),
    hardware: {
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      memoryGB: totalmem() / 1024 ** 3,
      platform: platform(),
    },
    dataset:
      '60-second 540p timeline, twelve 5-second segments, synthetic color/sine originals, cold per-owner cache, one render per process count; single-machine process scaling',
    results,
  };
  await writeFile('.local/bench/render.json', JSON.stringify(report, null, 2));
  const base = results[0]!.elapsedMs;
  await appendFile(
    'docs/BENCHMARKS.md',
    `\n## Render process scaling and queue latency — ${report.date}\n\nCommand: pnpm bench:render. ${report.dataset}. CPU: ${report.hardware.cpu}; ${report.hardware.logicalCpus} logical CPUs, ${report.hardware.memoryGB.toFixed(1)} GB RAM. Includes downloads, continuous audio, concat, upload, and polling; startup excluded. One measured run per configuration, no confidence intervals.\n\n| Processes | Wall ms | Speedup | Efficiency | Queue p50/p95/p99 ms | Segment p50/p95/p99 ms |\n|---|---|---|---|---|---|\n${results.map((r) => `| ${r.workers} | ${r.elapsedMs.toFixed(0)} | ${(base / r.elapsedMs).toFixed(2)} | ${(base / r.elapsedMs / r.workers).toFixed(2)} | ${[0.5, 0.95, 0.99].map((q) => quantile(r.queueWaitMs, q).toFixed(0)).join('/')} | ${[0.5, 0.95, 0.99].map((q) => quantile(r.segmentMs, q).toFixed(0)).join('/')} |`).join('\n')}\n\nQueue samples are the twelve concurrently submitted video segment jobs in each run; this is a bounded local burst, not a production capacity claim. Raw: .local/bench/render.json.\n`,
  );
  await writeFile(
    '.local/bench/render-scaling.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="260"><rect width="600" height="260" fill="white"/><text x="20" y="25">Cold render wall time (ms), same machine</text>${results.map((r, i) => `<text x="20" y="${65 + i * 45}">${r.workers} workers</text><rect x="110" y="${45 + i * 45}" width="${(r.elapsedMs / Math.max(...results.map((r) => r.elapsedMs))) * 360}" height="28" fill="#db4877"/><text x="${120 + (r.elapsedMs / Math.max(...results.map((r) => r.elapsedMs))) * 360}" y="${65 + i * 45}">${r.elapsedMs.toFixed(0)}</text>`).join('')}</svg>`,
  );
} finally {
  await workers(0);
  await queue.obliterate({ force: true });
  const qc = await queue.client,
    fc = await flow.client;
  await queue.close();
  await flow.close();
  qc.disconnect();
  fc.disconnect();
  for (const object of objectKeys) await storage.remove(object);
  storage.client.destroy();
  if (key.startsWith('benchmark-')) await store.db.dropDatabase();
  await store.close();
}
