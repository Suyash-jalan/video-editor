import type { Asset, Op, Timeline } from '@cutline/schema';
import { applyGroup, diff } from '@cutline/timeline-engine';

export function reviewOperations(
  base: Timeline,
  ops: Op[],
  assets: Asset[],
  rejectedIndexes: number[],
) {
  const rejected = new Set(rejectedIndexes),
    dependencyRejectedIndexes: number[] = [];
  let draft = base;
  const accepted: Op[] = [];
  for (const [index, op] of ops.entries()) {
    if (rejected.has(index)) continue;
    try {
      draft = applyGroup(draft, [op], assets).timeline;
      accepted.push(op);
    } catch {
      rejected.add(index);
      dependencyRejectedIndexes.push(index);
    }
  }
  const rejectedOperationIndexes = [...rejected].sort((a, b) => a - b);
  return {
    ops: accepted,
    draft,
    diff: diff(base, draft),
    rejectedOperationIndexes,
    dependencyRejectedIndexes,
  };
}
