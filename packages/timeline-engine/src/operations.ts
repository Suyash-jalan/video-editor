import { opSchema, type Op, type Timeline, type Clip } from '@cutline/schema';
import { clipEnd, snapToFrame } from './time';
import { TimelineError } from './validate';

export function fail(message: string): never {
  throw new TimelineError([{ code: 'operation', path: 'op', message }]);
}
function exists<T extends { id: string }>(items: T[], id: string): T {
  const item = items.find((i) => i.id === id);
  return item ?? fail(`Missing id ${id}`);
}
function unique<T extends { id: string }>(items: T[], id: string) {
  if (items.some((i) => i.id === id)) fail(`Duplicate id ${id}`);
}
function editable(t: Timeline, trackId: string) {
  if (exists(t.tracks, trackId).locked) fail(`Track ${trackId} is locked`);
}
function editableClip(t: Timeline, id: string): Clip {
  const c = exists(t.clips, id);
  editable(t, c.trackId);
  if (c.meta.protected) fail(`Clip ${id} is protected`);
  return c;
}
function normalizeClip(t: Timeline, c: Clip): Clip {
  const snap = (v: number) => snapToFrame(v, t.settings.fps);
  return {
    ...c,
    startTicks: snap(c.startTicks),
    inTicks: snap(c.inTicks),
    outTicks: snap(c.outTicks),
  };
}
function clampFades(t: Timeline, c: Clip) {
  const duration = clipEnd(c, t.settings.fps) - c.startTicks;
  c.fades = {
    inTicks: Math.min(c.fades.inTicks, duration),
    outTicks: Math.min(
      c.fades.outTicks,
      Math.max(0, duration - c.fades.inTicks),
    ),
  };
}

export function mutate(t: Timeline, raw: Op): Timeline {
  const op = opSchema.parse(raw);
  const snap = (v: number) => snapToFrame(v, t.settings.fps);
  switch (op.type) {
    case 'addTrack':
      unique(t.tracks, op.track.id);
      t.tracks.push(op.track);
      break;
    case 'removeTrack':
      editable(t, op.trackId);
      if (t.clips.some((c) => c.trackId === op.trackId && c.meta.protected))
        fail('Track contains a protected clip');
      t.tracks = t.tracks.filter((x) => x.id !== op.trackId);
      t.clips = t.clips.filter((x) => x.trackId !== op.trackId);
      break;
    case 'updateTrack':
      Object.assign(exists(t.tracks, op.trackId), op.props);
      break;
    case 'insertClip':
      unique(t.clips, op.clip.id);
      editable(t, op.clip.trackId);
      t.clips.push(normalizeClip(t, op.clip));
      break;
    case 'deleteClip':
      editableClip(t, op.clipId);
      t.clips = t.clips.filter((x) => x.id !== op.clipId);
      break;
    case 'splitClip': {
      const c = editableClip(t, op.clipId);
      unique(t.clips, op.rightClipId);
      const at = snap(op.atTicks);
      if (at <= c.startTicks || at >= clipEnd(c, t.settings.fps))
        fail('Split must be inside the clip');
      const source = snap(c.inTicks + (at - c.startTicks) * c.speed);
      if (source <= c.inTicks || source >= c.outTicks)
        fail('Split cannot produce an empty source range');
      const right = {
        ...c,
        id: op.rightClipId,
        startTicks: at,
        inTicks: source,
        fades: { inTicks: 0, outTicks: c.fades.outTicks },
      };
      c.outTicks = source;
      c.fades = { inTicks: c.fades.inTicks, outTicks: 0 };
      clampFades(t, c);
      clampFades(t, right);
      t.clips.push(right);
      break;
    }
    case 'trimClip': {
      const c = editableClip(t, op.clipId);
      const at = snap(op.toTicks);
      if (op.edge === 'start') {
        c.inTicks = snap(c.inTicks + (at - c.startTicks) * c.speed);
        c.startTicks = at;
      } else c.outTicks = snap(c.inTicks + (at - c.startTicks) * c.speed);
      clampFades(t, c);
      break;
    }
    case 'moveClip': {
      const c = editableClip(t, op.clipId);
      editable(t, op.trackId);
      c.trackId = op.trackId;
      c.startTicks = snap(op.startTicks);
      break;
    }
    case 'setClipProps':
      Object.assign(editableClip(t, op.clipId), op.props);
      break;
    case 'rippleDelete': {
      const start = snap(op.startTicks),
        end = snap(op.endTicks),
        delta = end - start;
      if (delta <= 0) fail('Ripple range must be positive');
      if (op.trackId) exists(t.tracks, op.trackId);
      const output: Clip[] = [];
      for (const clip of t.clips) {
        const finish = clipEnd(clip, t.settings.fps);
        if ((op.trackId && clip.trackId !== op.trackId) || finish <= start) {
          output.push(clip);
          continue;
        }
        editableClip(t, clip.id);
        if (clip.startTicks >= end) {
          output.push({ ...clip, startTicks: clip.startTicks - delta });
          continue;
        }
        const left = clip.startTicks < start,
          right = finish > end;
        if (left) {
          const cut = {
            ...clip,
            outTicks: snap(
              clip.inTicks + (start - clip.startTicks) * clip.speed,
            ),
            fades: { ...clip.fades, outTicks: 0 },
          };
          clampFades(t, cut);
          output.push(cut);
        }
        if (right) {
          const stem = `${clip.id.slice(0, 48)}:r:${start}:${end}`;
          let id = left ? stem : clip.id;
          if (left) {
            let suffix = 0;
            while ([...t.clips, ...output].some((c) => c.id === id))
              id = `${stem}-${++suffix}`;
          }
          const cut = {
            ...clip,
            id,
            startTicks: left ? start : Math.max(start, clip.startTicks - delta),
            inTicks: snap(clip.inTicks + (end - clip.startTicks) * clip.speed),
            fades: { ...clip.fades, inTicks: 0 },
          };
          clampFades(t, cut);
          output.push(cut);
        }
      }
      t.clips = output;
      // Track-scoped ripple deliberately does not move global captions/markers.
      if (!op.trackId) {
        t.markers = t.markers
          .filter((m) => m.timeTicks < start || m.timeTicks >= end)
          .map((m) => ({
            ...m,
            timeTicks: m.timeTicks >= end ? m.timeTicks - delta : m.timeTicks,
          }));
        t.captions = t.captions.flatMap((c) => {
          const words = c.words.flatMap((w) => {
            if (w.endTicks <= start) return [w];
            if (w.startTicks >= end)
              return [
                {
                  ...w,
                  startTicks: w.startTicks - delta,
                  endTicks: w.endTicks - delta,
                },
              ];
            return [];
          });
          return words.length
            ? [
                {
                  ...c,
                  words,
                  startTicks: words[0]!.startTicks,
                  endTicks: words[words.length - 1]!.endTicks,
                },
              ]
            : [];
        });
      }
      break;
    }
    case 'addCaptionSegments':
      for (const c of op.segments) {
        unique(t.captions, c.id);
        t.captions.push(c);
      }
      break;
    case 'updateCaptionSegment':
      Object.assign(exists(t.captions, op.id), op.props);
      break;
    case 'removeCaptionSegments':
      for (const id of op.ids) exists(t.captions, id);
      t.captions = t.captions.filter((c) => !op.ids.includes(c.id));
      break;
    case 'setCaptionStyle':
      for (const id of op.ids) exists(t.captions, id).style = op.style;
      break;
    case 'addMarker':
      unique(t.markers, op.marker.id);
      t.markers.push(op.marker);
      break;
    case 'removeMarker':
      exists(t.markers, op.id);
      t.markers = t.markers.filter((m) => m.id !== op.id);
      break;
    case 'setProjectSettings': {
      if (
        t.tracks.some((track) => track.locked) ||
        t.clips.some((c) => c.meta.protected)
      )
        fail(
          'Unlock tracks and protected clips before changing project settings',
        );
      Object.assign(t.settings, op.settings);
      t.clips = t.clips.map((c) => normalizeClip(t, c));
      break;
    }
    case 'restoreState':
      if (op.state.id !== t.id || op.state.projectId !== t.projectId)
        fail('Cannot restore a different timeline');
      return op.state;
    default: {
      const impossible: never = op;
      return impossible;
    }
  }
  return t;
}
