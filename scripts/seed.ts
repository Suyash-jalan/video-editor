import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { Storage } from '../packages/storage/src/index';
import { ingestQueue } from '../packages/queue/src/index';
import { type Asset, type Transcript } from '../packages/schema/src/index';
import { TimelineStore } from '../apps/api/src/persistence';
import { buildApp } from '../apps/api/src/app';
import { configSchema } from '../apps/api/src/config';
if (existsSync('.env')) loadEnvFile('.env');
const store = new TimelineStore(
    process.env.MONGO_URL ??
      'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
  ),
  storage = new Storage(),
  queue = ingestQueue();
await store.ready();
const app = await buildApp({ store, config: configSchema.parse(process.env) });
try {
  const email = process.env.DEMO_EMAIL ?? 'demo@cutline.local',
    password = process.env.DEMO_PASSWORD ?? 'cutline-demo-local';
  let auth = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password },
  });
  if (auth.statusCode === 409)
    auth = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email, password },
    });
  if (auth.statusCode !== 200 && auth.statusCode !== 201)
    throw new Error(auth.body);
  const ownerId = auth.json().id as string;
  let project = await store.db
    .collection('projects')
    .findOne({ ownerId, seedKey: 'creative-demo-v1', deleted: { $ne: true } });
  if (!project) {
    const created = await store.create(
      ownerId,
      'Cutline creative demo · synthetic media',
    );
    await store.db
      .collection('projects')
      .updateOne({ id: created.id }, { $set: { seedKey: 'creative-demo-v1' } });
    project = await store.db.collection('projects').findOne({ id: created.id });
  }
  if (!project) throw new Error('Demo project missing');
  const projectId = String(project.id),
    directory = resolve('fixtures/generated');
  await mkdir(directory, { recursive: true });
  const mainPath = resolve(directory, 'demo-90s.mp4');
  if (!existsSync(mainPath)) {
    const ffmpeg = spawnSync(
      process.env.FFMPEG_PATH ?? 'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=640x360:rate=30:duration=90',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=90',
        '-af',
        "volume=enable='between(t,2,3)+between(t,6,7)':volume=0",
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-threads',
        '2',
        '-g',
        '30',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        mainPath,
      ],
      { stdio: 'inherit', windowsHide: true },
    );
    if (ffmpeg.status !== 0) throw new Error('Could not generate demo media');
  }
  const bytes = await readFile(mainPath),
    checksum = createHash('sha256').update(bytes).digest('hex'),
    assets: Asset[] = [];
  for (const [role, kind] of [
    ['main', 'video'],
    ['broll', 'video'],
    ['music', 'music'],
  ] as const) {
    let asset: Asset | null = await store.db
      .collection<Asset>('assets')
      .findOne(
        { projectId, 'meta.seedRole': role },
        { projection: { _id: 0 } },
      );
    if (!asset) {
      const id = randomUUID(),
        key = `${ownerId}/${projectId}/${id}/original.mp4`;
      await storage.putFile(key, mainPath, 'video/mp4');
      asset = {
        id,
        projectId,
        kind,
        storageKey: key,
        durationTicks: 90 * 705600000,
        hasAudio: true,
        status: 'processing',
        source: 'generated',
        checksum,
        license: {
          name: 'CC0 synthetic fixture',
          attribution:
            'Generated locally with FFmpeg testsrc2 and sine; no real speaker or stock footage.',
        },
        meta: { name: `${role} · synthetic test pattern`, seedRole: role },
      };
      await store.db.collection('assets').insertOne({ ...asset });
      await queue.add(
        'ingest',
        { assetId: id, projectId },
        { jobId: `ingest-${id}` },
      );
    }
    assets.push(asset);
  }
  console.log(
    'Waiting for real probe, proxy, waveform, and analysis jobs. Keep pnpm dev running.',
  );
  const deadline = Date.now() + 10 * 60 * 1000;
  for (const asset of assets) {
    for (;;) {
      const current = await store.db
        .collection<Asset>('assets')
        .findOne({ id: asset.id });
      if (current?.status === 'ready') break;
      if (current?.status === 'failed')
        throw new Error(`Demo ingest failed: ${asset.id}`);
      if (Date.now() > deadline)
        throw new Error(
          'Demo ingest timed out. Start pnpm dev and rerun pnpm seed.',
        );
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  const main = assets[0]!,
    words: Transcript['words'] = [];
  await store.db
    .collection('assets')
    .updateOne({ id: assets[2]!.id }, { $set: { kind: 'music' } });
  for (const [start, text] of [
    [0, 'Welcome to this video.'],
    [4, 'Welcome to this video.'],
    [10, 'First we explain why a clear opening matters.'],
    [20, 'The best way to tell a story is to choose one useful idea.'],
    [31, 'Here is how the timeline keeps every decision reversible.'],
    [
      42,
      'An important mistake is adding pictures without checking their license.',
    ],
    [53, 'Music should leave enough space for the speaker to be heard.'],
    [64, 'Finally we can turn useful moments into separate vertical videos.'],
    [
      77,
      'Thanks for watching this synthetic demonstration of the editing workflow.',
    ],
  ] as const) {
    text.split(' ').forEach((text, index) =>
      words.push({
        text,
        startTicks: Math.round((start + index * 0.4) * 705600000),
        endTicks: Math.round((start + (index + 1) * 0.4) * 705600000),
      }),
    );
  }
  await store.db.collection('transcripts').updateOne(
    { assetId: main.id },
    {
      $set: {
        assetId: main.id,
        projectId,
        words,
        provider: 'mock',
        language: 'en',
        note: 'Explicit canned fixture transcript. The sine audio contains no actual speech; this is not an ASR result.',
      },
    },
    { upsert: true },
  );
  const loaded = await store.load(ownerId, projectId);
  if (!loaded.timeline.clips.length)
    await store.append(ownerId, projectId, {
      baseSeq: loaded.seq,
      groupId: 'seed-main-v1',
      ops: [
        {
          type: 'addTrack',
          track: {
            id: 'video',
            kind: 'video',
            name: 'Source recording',
            order: 0,
            muted: false,
            locked: false,
            gainDb: 0,
          },
        },
        {
          type: 'insertClip',
          clip: {
            id: 'main',
            trackId: 'video',
            assetId: main.id,
            startTicks: 0,
            inTicks: 0,
            outTicks: main.durationTicks,
            speed: 1,
            volumeDb: 0,
            fades: { inTicks: 0, outTicks: 0 },
            transform: { x: 0, y: 0, scale: 1, rotation: 0 },
            effects: [],
            meta: { origin: 'user' },
          },
        },
      ],
    });
  console.log(
    `Demo ready at http://localhost:5173 — ${email}. Password: ${password}`,
  );
  console.log(
    'Prompt: Tighten the first 15 seconds, remove repeated takes, add B-roll, add captions and music, and generate three Shorts.',
  );
} finally {
  await app.close();
  const client = await queue.client;
  await queue.close();
  client.disconnect();
  storage.client.destroy();
  await store.close();
}
