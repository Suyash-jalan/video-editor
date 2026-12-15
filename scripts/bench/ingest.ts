import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, mkdir, writeFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { cpus, totalmem } from 'node:os';
import { TimelineStore } from '../../apps/api/src/persistence';
import { Storage } from '../../packages/storage/src/index';
import { ingestQueue } from '../../packages/queue/src/index';
import type { Asset } from '../../packages/schema/src/index';
import { run } from '../../apps/worker-media/src/process';
const key = `ingest-benchmark-${randomUUID()}`,
  url = new URL(
    process.env.MONGO_URL ??
      'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
  );
url.pathname = `/${key}`;
process.env.QUEUE_PREFIX = key;
const path = resolve(
  process.env.BENCH_INPUT ?? 'fixtures/generated/three-hours.mp4',
);
if (!existsSync(path)) {
  if (process.env.BENCH_INPUT) throw new Error('BENCH_INPUT does not exist');
  if (!existsSync('fixtures/generated/speech.wav'))
    throw new Error(
      'Generate speech.wav with scripts/make-speech.ps1, or set BENCH_INPUT to a >=3-hour recording',
    );
  console.log(
    'Generating three hours of 320x180 1-fps color and looped local TTS speech.',
  );
  await run(
    process.env.FFMPEG_PATH ?? 'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x994466:s=320x180:r=1:d=10800',
      '-stream_loop',
      '-1',
      '-i',
      resolve('fixtures/generated/speech.wav'),
      '-t',
      '10800',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-threads',
      '2',
      '-g',
      '1',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '32k',
      '-ar',
      '16000',
      '-movflags',
      '+faststart',
      path,
    ],
    { timeoutMs: 1800000 },
  );
}
const probe = JSON.parse(
  (
    await run(process.env.FFPROBE_PATH ?? 'ffprobe', [
      '-v',
      'error',
      '-show_format',
      '-show_streams',
      '-of',
      'json',
      path,
    ])
  ).stdout.toString(),
) as { format: { duration: string }; streams: unknown[] };
if (Number(probe.format.duration) < 10800)
  throw new Error('Benchmark input must contain at least three hours');
const store = new TimelineStore(url.toString()),
  storage = new Storage(),
  queue = ingestQueue();
await store.ready();
let worker: ChildProcess | undefined;
const objectKeys = new Set<string>();
try {
  const project = await store.create(key, 'Three-hour measured ingest'),
    id = randomUUID(),
    sourceKey = `${key}/${project.id}/original.mp4`;
  await storage.putFile(sourceKey, path, 'video/mp4');
  objectKeys.add(sourceKey);
  const bytes = await readFile(path),
    asset: Asset = {
      id,
      projectId: project.id,
      kind: 'video',
      storageKey: sourceKey,
      durationTicks: 0,
      hasAudio: false,
      status: 'processing',
      source: 'generated',
      checksum: createHash('sha256').update(bytes).digest('hex'),
      meta: { name: 'Three-hour synthetic TTS benchmark' },
    };
  await store.db.collection('assets').insertOne({ ...asset });
  const providers = {
    ASR_PROVIDER: process.env.ASR_PROVIDER ?? 'mock',
    VISION_PROVIDER: process.env.VISION_PROVIDER ?? 'mock',
  };
  let logs = '';
  worker = spawn(
    process.execPath,
    ['--import', 'tsx', 'apps/worker-media/src/index.ts'],
    {
      env: {
        ...process.env,
        ...providers,
        MONGO_URL: url.toString(),
        MEDIA_CONCURRENCY: '2',
        LOG_LEVEL: 'error',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  worker.stdout?.on('data', (data) => {
    logs = (logs + String(data)).slice(-20000);
  });
  worker.stderr?.on('data', (data) => {
    logs = (logs + String(data)).slice(-20000);
  });
  const started = performance.now();
  await queue.add(
    'ingest',
    { assetId: id, projectId: project.id },
    { jobId: `ingest-${id}` },
  );
  let usableMs: number | undefined,
    current: Asset | null = null;
  const deadline = Date.now() + 3600000;
  while (Date.now() < deadline) {
    current = await store.db.collection<Asset>('assets').findOne({ id });
    if (current?.proxyKey && usableMs === undefined) {
      usableMs = performance.now() - started;
      console.log(
        `Proxy ready after ${(usableMs / 1000).toFixed(1)} seconds; remaining stages continue.`,
      );
    }
    if (current?.status === 'ready') break;
    if (current?.status === 'failed' || worker.exitCode !== null)
      throw new Error(JSON.stringify(current?.meta) + '\n' + logs);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (current?.status !== 'ready')
    throw new Error('Three-hour benchmark exceeded one hour');
  const elapsedMs = performance.now() - started,
    stages = current.meta.stages as Record<
      string,
      { elapsedMs: number; status: string }
    >,
    jobBusyFraction =
      Object.values(stages).reduce(
        (total, stage) => total + stage.elapsedMs,
        0,
      ) /
      elapsedMs /
      2;
  const report = {
    date: new Date().toISOString(),
    dataset: {
      path,
      bytes: bytes.length,
      durationSec: Number(probe.format.duration),
      streams: probe.streams,
    },
    hardware: {
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      memoryGB: totalmem() / 1024 ** 3,
    },
    providers,
    concurrency: 2,
    elapsedMs,
    usableMs,
    jobBusyFraction,
    stages,
  };
  await mkdir('.local/bench', { recursive: true });
  await writeFile('.local/bench/ingest.json', JSON.stringify(report, null, 2));
  await appendFile(
    'docs/BENCHMARKS.md',
    `\n## Three-hour asynchronous ingest — ${report.date}\n\nCommand: pnpm bench:ingest. Input: ${Number(probe.format.duration).toFixed(1)} s, ${(bytes.length / 1024 ** 2).toFixed(1)} MiB, generated 320x180 1-fps color with looped actual Windows TTS speech (or BENCH_INPUT override; see raw probe). CPU ${report.hardware.cpu}; ${report.hardware.logicalCpus} logical CPUs, ${report.hardware.memoryGB.toFixed(1)} GB RAM. Two real durable stage workers. ASR=${providers.ASR_PROVIDER}, vision=${providers.VISION_PROVIDER}. Mock stages do not perform recognition or semantic inference.\n\nTotal wall ${(elapsedMs / 1000).toFixed(2)} s; first proxy usable ${(Number(usableMs) / 1000).toFixed(2)} s. Busy-job occupancy ${(jobBusyFraction * 100).toFixed(1)}% (sum of stage wall time divided by two worker slots and total wall; includes I/O, not CPU utilization).\n\n| Stage | Wall seconds |\n|---|---|\n${Object.entries(
      stages,
    )
      .map(
        ([name, stage]) =>
          `| ${name} | ${(stage.elapsedMs / 1000).toFixed(2)} |`,
      )
      .join(
        '\n',
      )}\n\nRaw probe, providers and timings: .local/bench/ingest.json. This is a low-complexity synthetic scalability check, not a three-hour real-ASR or 1080p production benchmark.\n`,
  );
  console.log(JSON.stringify(report, null, 2));
  for (const output of Object.values(
    current.meta.outputs as Record<string, Record<string, unknown>>,
  ))
    for (const [field, value] of Object.entries(output))
      if (field.endsWith('Key') && typeof value === 'string')
        objectKeys.add(value);
} finally {
  if (worker?.pid) {
    if (process.platform === 'win32')
      await new Promise<void>((resolve) => {
        const stop = spawn(
          'taskkill',
          ['/PID', String(worker!.pid), '/T', '/F'],
          { windowsHide: true, stdio: 'ignore' },
        );
        stop.once('exit', () => resolve());
      });
    else {
      worker.kill('SIGTERM');
      await new Promise<void>((resolve) =>
        worker!.once('exit', () => resolve()),
      );
    }
  }
  await queue.obliterate({ force: true });
  const client = await queue.client;
  await queue.close();
  client.disconnect();
  for (const object of objectKeys) await storage.remove(object);
  storage.client.destroy();
  if (key.startsWith('ingest-benchmark-')) await store.db.dropDatabase();
  await store.close();
}
