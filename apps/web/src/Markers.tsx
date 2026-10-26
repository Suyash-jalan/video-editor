import type { Op, Timeline } from '@cutline/schema';
export function Markers({
  timeline,
  playhead,
  busy,
  change,
}: {
  timeline: Timeline;
  playhead: number;
  busy: boolean;
  change: (ops: Op[]) => Promise<void>;
}) {
  return (
    <details className="panel">
      <summary>Markers ({timeline.markers.length})</summary>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget,
            label = String(new FormData(form).get('label') ?? '').trim();
          if (label)
            void change([
              {
                type: 'addMarker',
                marker: { id: crypto.randomUUID(), timeTicks: playhead, label },
              },
            ]).then(() => form.reset());
        }}
      >
        <input
          name="label"
          aria-label="Marker label"
          required
          maxLength={256}
          placeholder="Marker at playhead"
        />
        <button disabled={busy}>Add marker</button>
      </form>
      {timeline.markers.map((marker) => (
        <div key={marker.id} className="row">
          <small>
            {(marker.timeTicks / 705600000).toFixed(2)} s · {marker.label}
          </small>
          <button
            className="secondary"
            disabled={busy}
            aria-label={`Delete marker ${marker.label}`}
            onClick={() =>
              void change([{ type: 'removeMarker', id: marker.id }])
            }
          >
            Delete
          </button>
        </div>
      ))}
    </details>
  );
}
