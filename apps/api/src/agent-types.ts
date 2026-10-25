import type { AgentPlan, Op, Timeline } from '@cutline/schema';
import type { Usage } from '@cutline/agent';
import type { diff } from '@cutline/timeline-engine';
export interface AgentRow {
  _id: string;
  id: string;
  ownerId: string;
  projectId: string;
  prompt: string;
  options: {
    draftRunId?: string | undefined;
    referenceAssetId?: string | undefined;
  };
  baseSeq: number;
  status: string;
  createdAt: string;
  provider: string;
  plan?: AgentPlan;
  ops?: Op[];
  draft?: Timeline;
  diff?: ReturnType<typeof diff>;
  warnings?: string[];
  error?: string;
  committedSeq?: number;
  reservedTokens: number;
  reservedUSD: number;
  usage: Usage;
  events: { type: string; at: string; detail: string }[];
}
export const numberEnv = (key: string, fallback: number) => {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${key}`);
  return value;
};
