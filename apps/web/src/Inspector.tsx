import type { Clip, Op, Timeline } from '@cutline/schema';
import {
  clipEnd,
  ticksToSeconds,
  secondsToTicks,
} from '@cutline/timeline-engine';
export function Inspector({
  clip,
  timeline,
  change,
  busy,
}: {
  clip: Clip | undefined;
  timeline: Timeline;
  change: (ops: Op[]) => Promise<void>;
  busy: boolean;
}) {
  if (!clip)
    return (
      <section className="panel inspector">
        <h3>Inspector</h3>
        <p className="muted">Select a timeline clip to edit its properties.</p>
      </section>
    );
  return (
    <section className="panel inspector">
      <h3>Inspector</h3>
      <p className="muted">{clip.id.slice(0, 12)}</p>
      <form
        key={JSON.stringify(clip)}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget),
            start = secondsToTicks(Number(form.get('start'))),
            end = secondsToTicks(Number(form.get('end')));
          void change([
            { type: 'trimClip', clipId: clip.id, edge: 'end', toTicks: end },
            {
              type: 'trimClip',
              clipId: clip.id,
              edge: 'start',
              toTicks: start,
            },
            {
              type: 'setClipProps',
              clipId: clip.id,
              props: {
                volumeDb: Number(form.get('gain')),
                speed: Number(form.get('speed')),
                transform: {
                  ...clip.transform,
                  scale: Number(form.get('scale')),
                },
              },
            },
          ]);
        }}
      >
        <label>
          Start on timeline (s)
          <input
            name="start"
            type="number"
            min={0}
            step="0.001"
            defaultValue={ticksToSeconds(clip.startTicks)}
          />
        </label>
        <label>
          End on timeline (s)
          <input
            name="end"
            type="number"
            min={0}
            step="0.001"
            defaultValue={ticksToSeconds(clipEnd(clip, timeline.settings.fps))}
          />
        </label>
        <label>
          Volume (dB)
          <input
            name="gain"
            type="number"
            min={-96}
            max={24}
            defaultValue={clip.volumeDb}
          />
        </label>
        <label>
          Speed
          <input
            name="speed"
            type="number"
            min={0.25}
            max={4}
            step={0.25}
            defaultValue={clip.speed}
          />
        </label>
        <label>
          Scale
          <input
            name="scale"
            type="number"
            min={0.01}
            max={100}
            step={0.1}
            defaultValue={clip.transform.scale}
          />
        </label>
        <button disabled={busy}>Apply properties</button>
      </form>
    </section>
  );
}
