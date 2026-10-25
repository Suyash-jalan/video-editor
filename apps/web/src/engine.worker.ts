import { expose } from 'comlink';
import { applyGroup } from '@cutline/timeline-engine';
import type { Asset, Op, Timeline } from '@cutline/schema';
export const engine = {
  apply: (timeline: Timeline, ops: Op[], assets: Asset[]) =>
    applyGroup(timeline, ops, assets),
};
export type Engine = typeof engine;
expose(engine);
