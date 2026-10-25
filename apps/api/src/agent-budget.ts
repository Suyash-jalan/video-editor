import type { TimelineStore } from './persistence';
import type { Usage } from '@cutline/agent';
import type { AgentRow } from './agent-types';
export async function finishAgent(
  store: TimelineStore,
  row: AgentRow,
  status: string,
  patch: Partial<AgentRow>,
  usage: Usage,
) {
  const rows = () => store.db.collection<AgentRow>('agentRuns');
  await store.client.withSession((session) =>
    session.withTransaction(async () => {
      const current = await rows().findOne({ id: row.id }, { session });
      if (!current) return;
      if (current.reservedTokens || current.reservedUSD)
        await store.db.collection('projects').updateOne(
          { id: row.projectId, ownerId: row.ownerId },
          {
            $inc: {
              agentReservedTokens: -current.reservedTokens,
              agentReservedUSD: -current.reservedUSD,
              agentSpentTokens: usage.inputTokens + usage.outputTokens,
              agentSpentUSD: usage.costUSD,
            },
          },
          { session },
        );
      await rows().updateOne(
        { id: row.id },
        {
          $set: {
            ...patch,
            status: current.status === 'canceled' ? 'canceled' : status,
            usage,
            reservedTokens: 0,
            reservedUSD: 0,
          },
        },
        { session },
      );
    }),
  );
}
