import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { emptyTimeline, type Asset, type Op } from '@cutline/schema';
import { applyGroup } from '@cutline/timeline-engine';
import { ApiError, type TimelineStore } from './persistence';
import type { AgentRow } from './agent-types';

// Metadata is copied; immutable media remains shared within the same owner.
// Maintenance retains the source prefix until all dependent projects are gone.
export function registerShorts(
  app: FastifyInstance,
  store: TimelineStore,
  owner: (r: FastifyRequest) => Promise<string>,
) {
  for (const action of ['commit', 'reject'] as const)
    app.post(`/agent/runs/:id/shorts/:shortId/${action}`, async (request) => {
      const ownerId = await owner(request),
        { id, shortId } = z
          .object({ id: z.string().uuid(), shortId: z.string().uuid() })
          .parse(request.params);
      return store.client.withSession((session) =>
        session.withTransaction(async () => {
          const runs = store.db.collection<AgentRow>('agentRuns'),
            row = await runs.findOne({ id, ownerId }, { session });
          if (!row) throw new ApiError(404, 'Agent run not found');
          const parent = await store.project(ownerId, row.projectId, session),
            short = row.shorts?.find((s) => s.id === shortId);
          if (!short) throw new ApiError(404, 'Short draft not found');
          if (short.status === 'committed') {
            if (action === 'reject')
              throw new ApiError(
                409,
                'Use the Short project history to undo committed changes',
              );
            return { projectId: short.projectId, status: short.status };
          }
          if (
            short.status !== 'draft' ||
            !['draft_ready', 'committed'].includes(row.status)
          )
            throw new ApiError(409, 'Short is no longer available');
          if (action === 'reject') {
            short.status = 'rejected';
            await runs.updateOne(
              { id },
              { $set: { shorts: row.shorts! } },
              { session },
            );
            return { status: 'rejected' };
          }
          // Serialize against deletion of the parent project.
          await store.db
            .collection('projects')
            .updateOne(
              { id: parent.id, deleted: { $ne: true } },
              { $inc: { shortCopies: 1 } },
              { session },
            );
          const sourceIds = [
              ...new Set(short.timeline.clips.map((c) => c.assetId)),
            ],
            sourceAssets = await store.db
              .collection<Asset>('assets')
              .find(
                { projectId: parent.id, id: { $in: sourceIds } },
                { session, projection: { _id: 0 } },
              )
              .toArray();
          if (
            sourceAssets.length !== sourceIds.length ||
            sourceAssets.some((a) => a.status !== 'ready')
          )
            throw new ApiError(409, 'Short source media is unavailable');
          const remap = new Map(
            sourceIds.map((source) => {
              // RFC 4122 version 5: Short UUID is the namespace, source ID the name.
              const digest = createHash('sha1')
                .update(Buffer.from(shortId.replaceAll('-', ''), 'hex'))
                .update(source)
                .digest();
              digest[6] = (digest[6]! & 15) | 80;
              digest[8] = (digest[8]! & 63) | 128;
              const h = digest.subarray(0, 16).toString('hex');
              return [
                source,
                `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`,
              ];
            }),
          );
          const assets = sourceAssets.map((a) => ({
            ...a,
            id: remap.get(a.id)!,
            projectId: shortId,
            meta: { ...a.meta, sharedSourceProjectId: parent.id },
          }));
          const empty = emptyTimeline(shortId),
            draft = {
              ...short.timeline,
              id: shortId,
              projectId: shortId,
              version: 0,
              clips: short.timeline.clips.map((c) => ({
                ...c,
                assetId: remap.get(c.assetId)!,
                meta: { ...c.meta, agentRunId: id },
              })),
            };
          const ops: Op[] = [
            { type: 'setProjectSettings', settings: draft.settings },
            ...draft.tracks.map((track) => ({
              type: 'addTrack' as const,
              track,
            })),
            ...draft.clips.map((clip) => ({
              type: 'insertClip' as const,
              clip,
            })),
          ];
          for (let i = 0; i < draft.captions.length; i += 2500)
            ops.push({
              type: 'addCaptionSegments',
              segments: draft.captions.slice(i, i + 2500),
            });
          ops.push(
            ...draft.markers.map((marker) => ({
              type: 'addMarker' as const,
              marker,
            })),
          );
          const changed = applyGroup(empty, ops, assets),
            now = new Date().toISOString(),
            groupId = `short-${shortId}`;
          await store.db
            .collection<{ _id: string } & Record<string, unknown>>('projects')
            .insertOne(
              {
                _id: shortId,
                id: shortId,
                ownerId,
                name: `${parent.name.slice(0, 100)} · ${short.name}`.slice(
                  0,
                  200,
                ),
                ...draft.settings,
                createdAt: now,
                updatedAt: now,
                headVersion: 1,
                undo: [groupId],
                redo: [],
                opCount: ops.length,
              },
              { session },
            );
          await store.db.collection('assets').insertMany(assets, { session });
          for (const collection of ['transcripts', 'analysis', 'scenes']) {
            const records = await store.db
              .collection(collection)
              .find(
                { projectId: parent.id, assetId: { $in: sourceIds } },
                { session, projection: { _id: 0 } },
              )
              .toArray();
            if (records.length)
              await store.db.collection(collection).insertMany(
                records.map((record) => ({
                  ...record,
                  projectId: shortId,
                  assetId: remap.get(String(record.assetId))!,
                })),
                { session },
              );
          }
          await store.db
            .collection<{ _id: string } & Record<string, unknown>>('snapshots')
            .insertOne(
              {
                _id: `${shortId}:0`,
                projectId: shortId,
                seq: 0,
                timeline: empty,
              },
              { session },
            );
          await store.db
            .collection<{ _id: string } & Record<string, unknown>>('opLog')
            .insertOne(
              {
                _id: `${shortId}:1`,
                projectId: shortId,
                seq: 1,
                groupId,
                ops,
                inverse: changed.inverse,
                actor: 'agent',
                agentRunId: id,
                ts: now,
                baseVersion: 0,
                fingerprint: createHash('sha256')
                  .update(JSON.stringify(ops))
                  .digest('hex'),
              },
              { session },
            );
          short.status = 'committed';
          short.projectId = shortId;
          await runs.updateOne(
            { id },
            { $set: { shorts: row.shorts! } },
            { session },
          );
          return { projectId: shortId, status: 'committed' };
        }),
      );
    });
}
