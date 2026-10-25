import { type Clip, type Fps, TICKS_PER_SECOND } from '@cutline/schema';
export function safeTick(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error('Tick arithmetic exceeds safe nonnegative integer range');
  return value;
}
export function secondsToTicks(seconds: number): number {
  return safeTick(Math.round(seconds * TICKS_PER_SECOND));
}
export function ticksToSeconds(ticks: number): number {
  return safeTick(ticks) / TICKS_PER_SECOND;
}
export function frameTicks(fps: Fps): number {
  return safeTick((TICKS_PER_SECOND * fps.denominator) / fps.numerator);
}
export function ticksToFrame(ticks: number, fps: Fps): number {
  return Math.round(safeTick(ticks) / frameTicks(fps));
}
export function snapToFrame(ticks: number, fps: Fps): number {
  return safeTick(Math.round(ticks / frameTicks(fps)) * frameTicks(fps));
}
export function clipDuration(clip: Clip, fps: Fps): number {
  return snapToFrame((clip.outTicks - clip.inTicks) / clip.speed, fps);
}
export function clipEnd(clip: Clip, fps: Fps): number {
  return safeTick(clip.startTicks + clipDuration(clip, fps));
}
