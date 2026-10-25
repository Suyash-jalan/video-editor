import { type Asset, type Op, type Timeline } from '@cutline/schema';
import { mutate } from './operations';
import { assertValid } from './validate';
import { diff } from './diff';
export * from './time';
export * from './validate';
export * from './diff';

// A portable recursive clone avoids platform-specific structuredClone dependencies.
export function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => copy(item)) as T;
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, copy(item)]),
    ) as T;
  return value;
}
export function applyGroup(
  timeline: Timeline,
  ops: readonly Op[],
  assets?: readonly Asset[],
) {
  let next = copy(timeline);
  for (const op of ops) next = mutate(next, copy(op));
  assertValid(next, assets);
  // One bounded state inverse per group preserves ordering and optional fields exactly.
  const inverse: Op[] = [{ type: 'restoreState', state: copy(timeline) }];
  return { timeline: next, inverse, changed: diff(timeline, next) };
}
export function apply(timeline: Timeline, op: Op, assets?: readonly Asset[]) {
  return applyGroup(timeline, [op], assets);
}
