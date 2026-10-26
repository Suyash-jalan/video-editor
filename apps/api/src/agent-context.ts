import { z } from 'zod';
import type { Asset, Op, Transcript } from '@cutline/schema';
import type { Context } from '@cutline/agent';
import type { TimelineStore } from './persistence';
import type { AgentRow } from './agent-types';
export async function loadAgentContext(store: TimelineStore, row: AgentRow) {
  const rows = () => store.db.collection<AgentRow>('agentRuns');
  const loaded = await store.load(row.ownerId, row.projectId, row.baseSeq),
    assets = await store.db
      .collection<Asset>('assets')
      .find({ projectId: row.projectId }, { projection: { _id: 0 } })
      .toArray(),
    transcripts = await store.db
      .collection<Transcript>('transcripts')
      .find({ projectId: row.projectId }, { projection: { _id: 0 } })
      .toArray(),
    analyses = await store.db
      .collection('analysis')
      .find({ projectId: row.projectId }, { projection: { _id: 0 } })
      .toArray();
  let base = loaded.timeline,
    previousOps: Op[] = [];
  if (row.options.draftRunId) {
    const previous = await rows().findOne({
      id: row.options.draftRunId,
      ownerId: row.ownerId,
      projectId: row.projectId,
      status: 'draft_ready',
    });
    if (!previous?.draft || previous.baseSeq !== row.baseSeq)
      throw new Error('Previous draft is unavailable or stale');
    base = previous.draft;
    previousOps = previous.ops ?? [];
  }
  const sceneData = await store.db
    .collection<{
      assetId: string;
      startTicks: number;
      endTicks: number;
      description?: string;
    }>('scenes')
    .find({ projectId: row.projectId }, { projection: { _id: 0 } })
    .toArray();
  const context: Context = {
    scenes: sceneData,
    timeline: base,
    assets,
    transcripts,
    analyses: analyses.map((a) => ({
      assetId: String(a.assetId),
      silences: z
        .array(
          z.object({
            startTicks: z.number().int().nonnegative(),
            endTicks: z.number().int().nonnegative(),
          }),
        )
        .parse(a.silences ?? []),
    })),
    ...(row.options.referenceAssetId
      ? { referenceAssetId: row.options.referenceAssetId }
      : {}),
  };

  return { loaded, assets, analyses, base, previousOps, sceneData, context };
}
