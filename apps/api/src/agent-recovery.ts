import type { Queue } from 'bullmq';
import type { TimelineStore } from './persistence';
import type { AgentRow, AgentJob } from './agent-types';
export async function recoverAgentJobs(
  store: TimelineStore,
  queue: Queue<AgentJob>,
) {
  await store.ready();
  const pending = await store.db
    .collection<AgentRow>('agentRuns')
    .find({
      status: {
        $in: [
          'queued',
          'retrieving',
          'planning',
          'generating_ops',
          'validating',
        ],
      },
    })
    .limit(1000)
    .toArray();
  for (const row of pending) {
    const id = `agent-${row.id}`,
      existing = await queue.getJob(id);
    if (existing) {
      const state = await existing.getState();
      if (state === 'completed' || state === 'failed') await existing.remove();
      else continue;
    }
    await queue.add('plan', { runId: row.id }, { jobId: id, attempts: 1 });
  }
}
