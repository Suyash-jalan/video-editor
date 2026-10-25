import { timelineSchema, type Timeline, type Asset } from '@cutline/schema';
import { clipDuration, clipEnd, frameTicks } from './time';
export interface ValidationIssue {
  code: string;
  path: string;
  message: string;
}
const compatibility = {
  video: ['video', 'image', 'generated'],
  broll: ['video', 'image', 'generated'],
  audio: ['audio', 'video', 'music'],
  music: ['music', 'audio', 'video'],
  caption: [],
} as const;
export function validate(
  timeline: Timeline,
  assets?: readonly Asset[],
): ValidationIssue[] {
  const parsed = timelineSchema.safeParse(timeline);
  if (!parsed.success)
    return parsed.error.issues.map((issue) => ({
      code: 'schema',
      path: issue.path.join('.'),
      message: issue.message,
    }));
  const issues: ValidationIssue[] = [];
  const add = (code: string, path: string, message: string) => {
    issues.push({ code, path, message });
  };
  let frame: number;
  try {
    frame = frameTicks(timeline.settings.fps);
    if (frame === 0) throw new Error();
  } catch {
    return [
      {
        code: 'fps',
        path: 'settings.fps',
        message: 'Frame rate must have integral tick duration',
      },
    ];
  }
  for (const collection of [
    'tracks',
    'clips',
    'captions',
    'markers',
  ] as const) {
    const ids = new Set<string>();
    timeline[collection].forEach((item) => {
      if (ids.has(item.id))
        add('duplicate', collection, `Duplicate id ${item.id}`);
      ids.add(item.id);
    });
  }
  const trackMap = new Map(timeline.tracks.map((t) => [t.id, t]));
  const assetMap = new Map(assets?.map((a) => [a.id, a]));
  for (const clip of timeline.clips) {
    const path = `clips.${clip.id}`;
    const track = trackMap.get(clip.trackId);
    if (!track) add('missing_track', path, 'Clip track does not exist');
    if (clip.inTicks >= clip.outTicks)
      add('range', path, 'Source range must be positive');
    if (
      [clip.startTicks, clip.inTicks, clip.outTicks].some(
        (t) => t % frame !== 0,
      )
    )
      add(
        'frame_alignment',
        path,
        'Clip range and position must be frame aligned',
      );
    try {
      const duration = clipDuration(clip, timeline.settings.fps);
      if (duration <= 0)
        add('duration', path, 'Clip duration must be positive');
      clipEnd(clip, timeline.settings.fps);
      if (clip.fades.inTicks + clip.fades.outTicks > duration)
        add('fades', path, 'Fades exceed clip duration');
    } catch {
      add('overflow', path, 'Clip duration overflows tick range');
    }
    if (assets) {
      const asset = assetMap.get(clip.assetId);
      if (!asset) add('missing_asset', path, 'Referenced asset does not exist');
      else {
        if (asset.projectId !== timeline.projectId)
          add('asset_owner', path, 'Asset belongs to another project');
        if (clip.outTicks > asset.durationTicks)
          add('asset_range', path, 'Source range exceeds asset duration');
        if (
          track &&
          !(compatibility[track.kind] as readonly string[]).includes(asset.kind)
        )
          add('asset_kind', path, 'Track cannot contain this asset kind');
      }
    }
  }
  for (const track of timeline.tracks) {
    const clips = timeline.clips
      .filter((c) => c.trackId === track.id)
      .sort((a, b) => a.startTicks - b.startTicks);
    for (let i = 1; i < clips.length; i++) {
      try {
        if (
          clips[i]!.startTicks < clipEnd(clips[i - 1]!, timeline.settings.fps)
        )
          add('overlap', `tracks.${track.id}`, 'Clips overlap');
      } catch {
        /* Overflow is already reported for the individual clip. */
      }
    }
  }
  const captions = [...timeline.captions].sort(
    (a, b) => a.startTicks - b.startTicks,
  );
  for (let i = 0; i < captions.length; i++) {
    const caption = captions[i]!;
    if (caption.startTicks >= caption.endTicks)
      add('caption_range', caption.id, 'Caption duration must be positive');
    if (i > 0 && captions[i - 1]!.endTicks > caption.startTicks)
      add('caption_overlap', caption.id, 'Captions overlap');
    let previous = caption.startTicks;
    for (const word of caption.words) {
      if (
        word.startTicks < previous ||
        word.endTicks <= word.startTicks ||
        word.endTicks > caption.endTicks
      )
        add(
          'word_range',
          caption.id,
          'Words must be ordered, non-overlapping and inside caption range',
        );
      previous = word.endTicks;
    }
  }
  return issues;
}
export class TimelineError extends Error {
  constructor(public readonly issues: ValidationIssue[]) {
    super(issues.map((i) => i.message).join('; '));
    this.name = 'TimelineError';
  }
}
export function assertValid(timeline: Timeline, assets?: readonly Asset[]) {
  const issues = validate(timeline, assets);
  if (issues.length) throw new TimelineError(issues);
}
