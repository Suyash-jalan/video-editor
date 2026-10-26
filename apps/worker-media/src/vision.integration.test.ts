import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { it, expect } from 'vitest';
import { TimelineStore } from '../../api/src/persistence';
import type { Asset } from '@cutline/schema';
import { indexVision } from './vision';
it.skipIf(process.env.RUN_MEDIA_INTEGRATION !== '1')(
  'validates and caches compatible vision results, charges before calls and stops at budget',
  async () => {
    const database = `cutline_vision_test_${randomUUID().replaceAll('-', '')}`,
      store = new TimelineStore(
        process.env.MONGO_URL ??
          'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
        database,
      ),
      old = { ...process.env };
    let requests = 0;
    const server = createServer((request, response) => {
      request.resume();
      requests++;
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  description: 'Synthetic provider response for a color frame',
                  shotType: 'static',
                  people: 0,
                  onScreenText: '',
                  objects: [],
                  mood: 'neutral',
                  qualityFlags: [],
                }),
              },
            },
          ],
        }),
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Provider address missing');
    Object.assign(process.env, {
      VISION_PROVIDER: 'compatible',
      VISION_BASE_URL: `http://127.0.0.1:${address.port}/v1`,
      VISION_MODEL: 'synthetic-test-only',
      VISION_PROJECT_TOKEN_BUDGET: '10000',
    });
    try {
      await store.ready();
      const project = await store.create('test-owner', 'Vision protocol test'),
        asset: Asset = {
          id: randomUUID(),
          projectId: project.id,
          kind: 'video',
          storageKey: 'fixture',
          durationTicks: 6 * 705600000,
          hasAudio: true,
          status: 'ready',
          source: 'generated',
          checksum: 'test',
          meta: {},
        };
      await store.db.collection('scenes').insertOne({
        assetId: asset.id,
        projectId: project.id,
        startTicks: 0,
        endTicks: asset.durationTicks,
      });
      await indexVision(
        asset,
        resolve('fixtures/generated/foundation.mp4'),
        store.db,
      );
      expect(requests).toBe(1);
      expect(
        (await store.db.collection('projects').findOne({ id: project.id }))!
          .visionChargedTokens,
      ).toBe(3700);
      await indexVision(
        asset,
        resolve('fixtures/generated/foundation.mp4'),
        store.db,
      );
      expect(requests).toBe(1);
      process.env.VISION_MODEL = 'uncached-test';
      process.env.VISION_PROJECT_TOKEN_BUDGET = '1';
      await expect(
        indexVision(
          asset,
          resolve('fixtures/generated/foundation.mp4'),
          store.db,
        ),
      ).rejects.toThrow('budget');
      expect(requests).toBe(1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      for (const key of [
        'VISION_PROVIDER',
        'VISION_BASE_URL',
        'VISION_MODEL',
        'VISION_PROJECT_TOKEN_BUDGET',
      ]) {
        if (old[key] === undefined) delete process.env[key];
        else process.env[key] = old[key];
      }
      if (database.startsWith('cutline_vision_test_'))
        await store.db.dropDatabase();
      await store.close();
    }
  },
  30000,
);
