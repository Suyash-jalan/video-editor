import { useRef, useState } from 'react';
import type { Op, Timeline, Asset } from '@cutline/schema';
import { ClipMedia } from './ClipMedia';
import {
  clipEnd,
  duration,
  ticksToSeconds,
  secondsToTicks,
} from '@cutline/timeline-engine';
interface Props {
  timeline: Timeline;
  assets: Asset[];
  wordTicks?: number[];
  playhead: number;
  seek: (tick: number) => void;
  selected: string[];
  select: (ids: string[]) => void;
  change: (ops: Op[]) => Promise<void>;
  busy: boolean;
  zoom: number;
  draftDiff?:
    | { added: string[]; removed: string[]; moved: string[]; trimmed: string[] }
    | undefined;
  baseTimeline?: Timeline | undefined;
}
export function TimelineView({
  timeline,
  assets,
  wordTicks = [],
  playhead,
  seek,
  selected,
  select,
  change,
  busy,
  zoom,
  draftDiff,
  baseTimeline,
}: Props) {
  const [scroll, setScroll] = useState(0),
    [width, setWidth] = useState(1200);
  const pane = useRef<HTMLDivElement>(null);
  const seconds = Math.max(30, ticksToSeconds(duration(timeline)) + 10),
    totalWidth = seconds * zoom;
  const rawTimeAt = (x: number) =>
    secondsToTicks(
      Math.max(
        0,
        (x -
          pane.current!.getBoundingClientRect().left +
          pane.current!.scrollLeft -
          160) /
          zoom,
      ),
    );
  const timeAt = (x: number) => {
    const raw = rawTimeAt(x),
      candidates = [
        playhead,
        ...timeline.markers.map((m) => m.timeTicks),
        ...timeline.clips.flatMap((c) => [
          c.startTicks,
          clipEnd(c, timeline.settings.fps),
        ]),
        ...wordTicks,
      ],
      closest = candidates.reduce(
        (best, tick) =>
          Math.abs(tick - raw) < Math.abs(best - raw) ? tick : best,
        raw + 705600000,
      );
    return Math.abs(closest - raw) <= (705600000 * 8) / zoom ? closest : raw;
  };
  return (
    <section className="timeline-panel" aria-label="Multitrack timeline">
      <div
        className="timeline-scroll"
        ref={pane}
        onScroll={(event) => {
          setScroll(event.currentTarget.scrollLeft);
          setWidth(event.currentTarget.clientWidth);
        }}
      >
        <div className="timeline-content" style={{ width: totalWidth + 160 }}>
          <div
            className="ruler"
            onClick={(event) => seek(timeAt(event.clientX))}
          >
            <div className="track-label">Time</div>
            {Array.from({ length: Math.ceil(seconds / 5) }, (_, i) => i * 5)
              .filter(
                (sec) =>
                  sec * zoom > scroll - 100 && sec * zoom < scroll + width,
              )
              .map((sec) => (
                <span key={sec} style={{ left: 160 + sec * zoom }}>
                  {sec}s
                </span>
              ))}
          </div>
          {[...timeline.tracks]
            .sort((a, b) => a.order - b.order)
            .map((track) => (
              <div
                className="track-row"
                key={track.id}
                data-track-id={track.id}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const id = event.dataTransfer.getData('text/clip-id');
                  if (id && !busy)
                    void change([
                      {
                        type: 'moveClip',
                        clipId: id,
                        trackId: track.id,
                        startTicks: timeAt(event.clientX),
                      },
                    ]);
                }}
                onClick={(event) => {
                  if (event.target === event.currentTarget)
                    seek(timeAt(event.clientX));
                }}
              >
                <div className="track-label">
                  <strong>{track.name}</strong>
                  <small>{track.kind}</small>
                  <input
                    aria-label={`${track.name} gain dB`}
                    type="number"
                    min={-96}
                    max={24}
                    step={1}
                    defaultValue={track.gainDb}
                    key={`${track.id}-${track.gainDb}`}
                    disabled={busy || track.locked}
                    onBlur={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value) && value !== track.gainDb)
                        void change([
                          {
                            type: 'updateTrack',
                            trackId: track.id,
                            props: {
                              gainDb: Math.max(-96, Math.min(24, value)),
                            },
                          },
                        ]);
                    }}
                    style={{ width: 65 }}
                  />
                  <div className="row">
                    <button
                      aria-label={`${track.name} mute`}
                      aria-pressed={track.muted}
                      disabled={busy}
                      onClick={() =>
                        void change([
                          {
                            type: 'updateTrack',
                            trackId: track.id,
                            props: { muted: !track.muted },
                          },
                        ])
                      }
                    >
                      {track.muted ? 'Unmute' : 'Mute'}
                    </button>
                    <button
                      aria-label={`${track.name} lock`}
                      aria-pressed={track.locked}
                      disabled={busy}
                      onClick={() =>
                        void change([
                          {
                            type: 'updateTrack',
                            trackId: track.id,
                            props: { locked: !track.locked },
                          },
                        ])
                      }
                    >
                      {track.locked ? 'Unlock' : 'Lock'}
                    </button>
                  </div>
                </div>
                {timeline.clips
                  .filter(
                    (clip) =>
                      clip.trackId === track.id &&
                      ticksToSeconds(clipEnd(clip, timeline.settings.fps)) *
                        zoom >
                        scroll - 160 &&
                      ticksToSeconds(clip.startTicks) * zoom < scroll + width,
                  )
                  .map((clip) => (
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`Clip ${clip.id}`}
                      aria-pressed={selected.includes(clip.id)}
                      className={`timeline-clip ${selected.includes(clip.id) ? 'selected' : ''} ${track.kind} ${draftDiff?.added.includes(clip.id) ? 'draft-added' : draftDiff?.trimmed.includes(clip.id) || draftDiff?.moved.includes(clip.id) ? 'draft-changed' : ''}`}
                      style={{
                        left: 160 + ticksToSeconds(clip.startTicks) * zoom,
                        width: Math.max(
                          4,
                          ticksToSeconds(
                            clipEnd(clip, timeline.settings.fps) -
                              clip.startTicks,
                          ) * zoom,
                        ),
                      }}
                      key={clip.id}
                      draggable={!track.locked && !busy}
                      onDragStart={(event) =>
                        event.dataTransfer.setData('text/clip-id', clip.id)
                      }
                      onClick={(event) =>
                        select(
                          event.shiftKey
                            ? [...new Set([...selected, clip.id])]
                            : [clip.id],
                        )
                      }
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') select([clip.id]);
                      }}
                    >
                      <ClipMedia
                        asset={assets.find((a) => a.id === clip.assetId)}
                        clip={clip}
                      />
                      {(['start', 'end'] as const).map((edge) => (
                        <button
                          key={edge}
                          className={`trim-handle ${edge}`}
                          aria-label={`Trim ${edge} of ${clip.id}`}
                          disabled={busy || track.locked}
                          onPointerDown={(event) => {
                            event.stopPropagation();
                            event.currentTarget.setPointerCapture(
                              event.pointerId,
                            );
                          }}
                          onPointerUp={(event) => {
                            event.stopPropagation();
                            if (
                              event.currentTarget.hasPointerCapture(
                                event.pointerId,
                              )
                            ) {
                              event.currentTarget.releasePointerCapture(
                                event.pointerId,
                              );
                              void change([
                                {
                                  type: 'trimClip',
                                  clipId: clip.id,
                                  edge,
                                  toTicks: timeAt(event.clientX),
                                },
                              ]);
                            }
                          }}
                        />
                      ))}
                      <span>{clip.assetId.slice(0, 8)}</span>
                      <small>
                        {ticksToSeconds(clip.inTicks).toFixed(2)}–
                        {ticksToSeconds(clip.outTicks).toFixed(2)} ·{' '}
                        {clip.speed}×
                      </small>
                    </div>
                  ))}
                {baseTimeline?.clips
                  .filter(
                    (clip) =>
                      clip.trackId === track.id &&
                      draftDiff?.removed.includes(clip.id) &&
                      ticksToSeconds(clipEnd(clip, baseTimeline.settings.fps)) *
                        zoom >
                        scroll - 160 &&
                      ticksToSeconds(clip.startTicks) * zoom < scroll + width,
                  )
                  .map((clip) => (
                    <div
                      className="timeline-clip draft-removed"
                      role="img"
                      aria-label={`Removed clip ${clip.id} ghost`}
                      key={`removed-${clip.id}`}
                      style={{
                        left: 160 + ticksToSeconds(clip.startTicks) * zoom,
                        width: Math.max(
                          4,
                          ticksToSeconds(
                            clipEnd(clip, baseTimeline.settings.fps) -
                              clip.startTicks,
                          ) * zoom,
                        ),
                      }}
                    >
                      <span>Removed · {clip.assetId.slice(0, 8)}</span>
                    </div>
                  ))}
              </div>
            ))}
          {timeline.captions.length > 0 && (
            <div className="track-row caption-row">
              <div className="track-label">Captions</div>
              {timeline.captions
                .filter(
                  (c) =>
                    ticksToSeconds(c.endTicks) * zoom > scroll - 160 &&
                    ticksToSeconds(c.startTicks) * zoom < scroll + width,
                )
                .map((c) => (
                  <input
                    aria-label={`Caption ${c.id}`}
                    key={c.id}
                    defaultValue={c.words.map((w) => w.text).join(' ')}
                    className="caption-block"
                    style={{
                      left: 160 + ticksToSeconds(c.startTicks) * zoom,
                      width: Math.max(
                        40,
                        ticksToSeconds(c.endTicks - c.startTicks) * zoom,
                      ),
                    }}
                    onBlur={(event) => {
                      const text = event.currentTarget.value.trim();
                      if (text)
                        void change([
                          {
                            type: 'updateCaptionSegment',
                            id: c.id,
                            props: {
                              words: [
                                {
                                  text,
                                  startTicks: c.startTicks,
                                  endTicks: c.endTicks,
                                },
                              ],
                            },
                          },
                        ]);
                    }}
                  />
                ))}
            </div>
          )}
          {timeline.markers.map((marker) => (
            <button
              className="marker"
              key={marker.id}
              title={marker.label}
              style={{ left: 160 + ticksToSeconds(marker.timeTicks) * zoom }}
              onClick={() => seek(marker.timeTicks)}
            >
              ◆
            </button>
          ))}
          <div
            className="playhead"
            aria-hidden="true"
            style={{ left: 160 + ticksToSeconds(playhead) * zoom }}
          />
        </div>
      </div>
      {timeline.tracks.length === 0 && (
        <p className="muted">Add a track or insert media to start editing.</p>
      )}
    </section>
  );
}
