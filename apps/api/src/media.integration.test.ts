import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { configSchema } from './config';
import { TimelineStore } from './persistence';
import { Storage } from '@cutline/storage';
import { ingestQueue } from '@cutline/queue';
import type { Asset } from '@cutline/schema';
describe.skipIf(process.env.RUN_MEDIA_INTEGRATION !== '1')(
  'real resumable upload and FFmpeg ingest',
  () => {
    const database = `cutline_media_test_${randomUUID().replaceAll('-', '')}`,
      url = new URL(
        process.env.MONGO_URL ??
          'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
      );
    url.pathname = `/${database}`;
    const store = new TimelineStore(url.toString()),
      storage = new Storage();
    const config = configSchema.parse({
      MONGO_URL: url.toString(),
      LOG_LEVEL: 'error',
    });
    let app: Awaited<ReturnType<typeof buildApp>>,
      worker: ChildProcess,
      logs = '',
      cookie = '',
      csrf = '',
      projectId = '',
      uploadId = '';
    const headers = () => ({
      cookie,
      'x-csrf-token': csrf,
      origin: config.WEB_ORIGIN,
    });
    const keys: string[] = [];
    beforeAll(async () => {
      process.env.QUEUE_PREFIX = database;
      await store.ready();
      app = await buildApp({ config, store });
      worker = spawn(
        process.execPath,
        ['--import', 'tsx', resolve('apps/worker-media/src/index.ts')],
        {
          env: {
            ...process.env,
            MONGO_URL: url.toString(),
            ASR_PROVIDER: 'mock',
            QUEUE_PREFIX: database,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        },
      );
      worker.stdout?.on('data', (chunk) => {
        logs = (logs + chunk).slice(-10000);
      });
      worker.stderr?.on('data', (chunk) => {
        logs = (logs + chunk).slice(-10000);
      });
      const auth = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          email: `${database}@example.test`,
          password: 'a strong test password',
        },
      });
      expect(auth.statusCode).toBe(200);
      cookie = auth.headers['set-cookie']!.toString().split(';')[0]!;
      csrf = auth.json().csrf;
      const project = await app.inject({
        method: 'POST',
        url: '/projects',
        headers: headers(),
        payload: { name: 'Upload integration' },
      });
      projectId = project.json().id;
    }, 30000);
    afterAll(async () => {
      worker?.kill();
      await app?.close();
      const queue = ingestQueue();
      await queue.obliterate({ force: true });
      await queue.close();
      (await queue.client).disconnect();
      for (const key of keys) await storage.remove(key);
      storage.client.destroy();
      if (database.startsWith('cutline_media_test_'))
        await store.db.dropDatabase();
      await store.close();
      delete process.env.QUEUE_PREFIX;
    }, 30000);
    it('detects corrupted parts, recovers uploaded parts after API restart and completes indexing', async () => {
      const fixture = await readFile('fixtures/generated/foundation.mp4'),
        padding = Buffer.alloc(9 * 1024 ** 2);
      padding.writeUInt32BE(padding.length, 0);
      padding.write('free', 4);
      const bytes = Buffer.concat([fixture, padding]);
      const init = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/uploads`,
        headers: headers(),
        payload: {
          name: "hostile; $(delete) ' video.mp4",
          size: bytes.length,
          contentType: 'video/mp4',
        },
      });
      expect(init.statusCode, init.body).toBe(201);
      uploadId = init.json().uploadId;
      const partSize = init.json().partSize;
      async function sendPart(n: number, corrupt = false) {
        const part = bytes.subarray(
            (n - 1) * partSize,
            Math.min(n * partSize, bytes.length),
          ),
          checksum = createHash('sha256').update(part).digest('base64');
        const signed = await app.inject({
          method: 'POST',
          url: `/uploads/${uploadId}/parts/${n}/url`,
          headers: headers(),
          payload: { checksum },
        });
        expect(signed.statusCode, signed.body).toBe(200);
        return fetch(signed.json().url, {
          method: 'PUT',
          headers: signed.json().headers,
          body: corrupt ? Buffer.from('bad data') : part,
        });
      }
      const corrupted = await sendPart(1, true);
      expect(corrupted.ok).toBe(false);
      const correct = await sendPart(1);
      expect(correct.ok, await correct.text()).toBe(true);
      await app.close();
      app = await buildApp({ config, store });
      const resumed = await app.inject({
        url: `/uploads/${uploadId}`,
        headers: headers(),
      });
      expect(
        resumed.json().completedParts.map((p: { number: number }) => p.number),
      ).toEqual([1]);
      const missing = await app.inject({
        method: 'POST',
        url: `/uploads/${uploadId}/complete`,
        headers: headers(),
      });
      expect(missing.statusCode, missing.body).toBe(422);
      const last = await sendPart(2);
      expect(last.ok, await last.text()).toBe(true);
      const completed = await app.inject({
        method: 'POST',
        url: `/uploads/${uploadId}/complete`,
        headers: headers(),
      });
      expect(completed.statusCode, completed.body).toBe(200);
      const row = await store.db
        .collection<Asset>('assets')
        .findOne({ id: uploadId });
      keys.push(row!.storageKey);
      const deadline = Date.now() + 60000;
      let item = row;
      while (Date.now() < deadline && item?.status !== 'ready') {
        await new Promise((resolve) => setTimeout(resolve, 250));
        item = await store.db
          .collection<Asset>('assets')
          .findOne({ id: uploadId });
      }
      expect(item?.status, JSON.stringify(item?.meta) + '\n' + logs).toBe(
        'ready',
      );
      const proxy = await app.inject({
        url: `/assets/${uploadId}/proxy-url`,
        headers: headers(),
      });
      expect(proxy.statusCode).toBe(200);
      expect((await fetch(proxy.json().url)).ok).toBe(true);
      const transcript = await app.inject({
        url: `/assets/${uploadId}/transcript`,
        headers: headers(),
      });
      expect(transcript.json()[0].provider).toBe('mock');
      expect(transcript.json()[0].words).toEqual([]);
      const scenes = await app.inject({
        url: `/assets/${uploadId}/scenes`,
        headers: headers(),
      });
      expect(scenes.json().length).toBeGreaterThanOrEqual(2);
      for (const output of Object.values(
        (item!.meta.outputs ?? {}) as Record<string, Record<string, unknown>>,
      ))
        for (const [key, value] of Object.entries(output))
          if (key.endsWith('Key') && typeof value === 'string')
            keys.push(value);
    }, 90000);
  },
);
