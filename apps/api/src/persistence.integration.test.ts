import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { configSchema } from './config';
import { TimelineStore } from './persistence';
import {
  clip,
  asset,
  F,
  track,
} from '../../../packages/timeline-engine/src/fixtures.test-helper';

describe.skipIf(process.env.RUN_INTEGRATION !== '1')(
  'real Mongo transactions and HTTP security',
  () => {
    const database = `cutline_test_${randomUUID().replaceAll('-', '')}`;
    const config = configSchema.parse({
      MONGO_URL:
        process.env.MONGO_URL ??
        'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
      LOG_LEVEL: 'silent',
    });
    const store = new TimelineStore(config.MONGO_URL, database);
    let app: FastifyInstance,
      cookie = '',
      csrf = '',
      projectId = '';
    const headers = () => ({
      cookie,
      'x-csrf-token': csrf,
      origin: config.WEB_ORIGIN,
    });
    beforeAll(async () => {
      await store.ready();
      app = await buildApp({ config, store });
    }, 30000);
    afterAll(async () => {
      await app?.close();
      if (database.startsWith('cutline_test_')) await store.db.dropDatabase();
      await store.close();
    });
    it('registers with Argon2 and a secure session; rejects duplicate account and invalid password', async () => {
      const body = {
        email: 'editor@example.test',
        password: 'correct horse battery staple',
      };
      const r = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: body,
      });
      expect(r.statusCode).toBe(200);
      cookie = r.headers['set-cookie']!.toString().split(';')[0]!;
      csrf = r.json().csrf;
      expect(r.headers['set-cookie']).toContain('HttpOnly');
      expect(r.headers['set-cookie']).toContain('SameSite=Strict');
      expect(
        (await store.db.collection('users').findOne({ email: body.email }))!
          .passwordHash,
      ).toMatch(/^\$argon2id\$/);
      expect(
        (
          await app.inject({ method: 'GET', url: '/me', headers: headers() })
        ).json().email,
      ).toBe(body.email);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/auth/register',
            payload: body,
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/auth/login',
            payload: { ...body, password: 'wrong password 123' },
          })
        ).statusCode,
      ).toBe(401);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/auth/login',
            payload: body,
          })
        ).statusCode,
      ).toBe(200);
    });
    it('requires authentication, CSRF and matching origin on writes', async () => {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/projects',
            payload: { name: 'x' },
          })
        ).statusCode,
      ).toBe(401);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/projects',
            headers: { cookie },
            payload: { name: 'x' },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/projects',
            headers: { ...headers(), origin: 'https://attacker.invalid' },
            payload: { name: 'x' },
          })
        ).statusCode,
      ).toBe(403);
      const r = await app.inject({
        method: 'POST',
        url: '/projects',
        headers: headers(),
        payload: { name: 'Timeline test' },
      });
      expect(r.statusCode).toBe(201);
      projectId = r.json().id;
      await store.db.collection('assets').insertOne({ ...asset, projectId });
    });
    it('commits, handles stale heads, rejects invalid edits and preserves atomic history', async () => {
      const body = {
        baseSeq: 0,
        groupId: 'initial',
        ops: [
          { type: 'addTrack', track: track() },
          { type: 'insertClip', clip: clip() },
        ],
      };
      const response = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/ops`,
        headers: headers(),
        payload: body,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().seq).toBe(1);
      const retry = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/ops`,
        headers: headers(),
        payload: body,
      });
      expect(retry.statusCode).toBe(200);
      expect(retry.json()).toEqual(response.json());
      expect(
        await store.db.collection('opLog').countDocuments({ projectId }),
      ).toBe(1);
      const stale = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/ops`,
        headers: headers(),
        payload: { ...body, groupId: 'stale' },
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().details.currentHead).toBe(1);
      const invalid = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/ops`,
        headers: headers(),
        payload: {
          baseSeq: 1,
          groupId: 'invalid',
          ops: [{ type: 'insertClip', clip: clip('overlap') }],
        },
      });
      expect(invalid.statusCode).toBe(422);
      expect(
        (
          await store.load(
            (await store.db.collection('projects').findOne({ id: projectId }))!
              .ownerId,
            projectId,
          )
        ).seq,
      ).toBe(1);
      const internal = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/ops`,
        headers: headers(),
        payload: {
          baseSeq: 1,
          groupId: 'internal',
          ops: [{ type: 'restoreState', state: response.json().timeline }],
        },
      });
      expect(internal.statusCode).toBe(400);
    });
    it('records exact undo/redo as new op groups and restores named versions', async () => {
      const before = (
        await app.inject({
          url: `/projects/${projectId}/timeline`,
          headers: headers(),
        })
      ).json().timeline;
      const version = (
        await app.inject({
          method: 'POST',
          url: `/projects/${projectId}/versions`,
          headers: headers(),
          payload: { name: 'Original' },
        })
      ).json();
      const edit = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/ops`,
        headers: headers(),
        payload: {
          baseSeq: 1,
          groupId: 'trim',
          ops: [
            { type: 'trimClip', clipId: 'c', edge: 'start', toTicks: 30 * F },
          ],
        },
      });
      expect(edit.statusCode).toBe(200);
      const undo = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/undo`,
        headers: headers(),
        payload: { baseSeq: 2, groupId: 'undo-trim' },
      });
      expect(undo.statusCode).toBe(200);
      expect({ ...undo.json().timeline, version: before.version }).toEqual(
        before,
      );
      const redo = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/redo`,
        headers: headers(),
        payload: { baseSeq: 3, groupId: 'redo-trim' },
      });
      expect(redo.statusCode).toBe(200);
      expect(redo.json().timeline.clips[0].inTicks).toBe(30 * F);
      const restored = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/versions/${version.id}/restore`,
        headers: headers(),
        payload: { baseSeq: 4, groupId: 'restore-original' },
      });
      expect(restored.statusCode).toBe(200);
      expect({ ...restored.json().timeline, version: before.version }).toEqual(
        before,
      );
      expect(
        await store.db.collection('opLog').countDocuments({ projectId }),
      ).toBe(5);
    });
    it('resolves concurrent writes with one winner and snapshots after 200 operations', async () => {
      const replies = await Promise.all(
        ['race-a', 'race-b'].map((groupId) =>
          app.inject({
            method: 'POST',
            url: `/projects/${projectId}/ops`,
            headers: headers(),
            payload: {
              baseSeq: 5,
              groupId,
              ops: [
                {
                  type: 'addMarker',
                  marker: { id: groupId, timeTicks: F, label: groupId },
                },
              ],
            },
          }),
        ),
      );
      expect(replies.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const response = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/ops`,
        headers: headers(),
        payload: {
          baseSeq: 6,
          groupId: 'bulk',
          ops: Array.from({ length: 200 }, (_, n) => ({
            type: 'addMarker',
            marker: { id: `bulk-${n}`, timeTicks: n * F, label: `Marker ${n}` },
          })),
        },
      });
      expect(response.statusCode).toBe(200);
      expect(
        await store.db
          .collection('snapshots')
          .countDocuments({ projectId, seq: 7 }),
      ).toBe(1);
      expect(
        (
          await app.inject({
            url: `/projects/${projectId}/timeline`,
            headers: headers(),
          })
        ).json(),
      ).toEqual(response.json());
    });
    it('scopes all reads and writes by owner and ends sessions on logout', async () => {
      const r = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          email: 'other@example.test',
          password: 'different strong password',
        },
      });
      const other = {
        cookie: r.headers['set-cookie']!.toString().split(';')[0]!,
        'x-csrf-token': r.json().csrf,
      };
      for (const path of ['', '/timeline', '/versions'])
        expect(
          (
            await app.inject({
              url: `/projects/${projectId}${path}`,
              headers: other,
            })
          ).statusCode,
        ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/projects/${projectId}`,
            headers: other,
            payload: { name: 'stolen' },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/auth/logout',
            headers: headers(),
          })
        ).statusCode,
      ).toBe(204);
      expect(
        (await app.inject({ url: '/me', headers: { cookie } })).statusCode,
      ).toBe(401);
    });
  },
);
