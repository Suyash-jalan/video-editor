import { useEffect, useRef, useState } from 'react';
import type { Asset, Clip, Timeline, Track } from '@cutline/schema';
import { clipEnd, ticksToSeconds } from '@cutline/timeline-engine';
import { api } from './api';
interface Props {
  timeline: Timeline;
  assets: Asset[];
  playhead: number;
  playing: boolean;
  seek: (tick: number) => void;
  setPlaying: (value: boolean) => void;
}
function Layer({
  clip,
  track,
  url,
  time,
  playing,
  context,
  active = true,
}: {
  clip: Clip;
  track: Track;
  url: string;
  time: number;
  playing: boolean;
  context: AudioContext | undefined;
  active?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null),
    source = useRef<MediaElementAudioSourceNode | undefined>(undefined),
    gain = useRef<GainNode | undefined>(undefined);
  const visual = active && (track.kind === 'video' || track.kind === 'broll');
  useEffect(() => {
    const video = ref.current;
    if (!video || !context) return;
    // Strict Mode replays effects on the same media element. A media source may
    // only be constructed once for an element; reuse it across effect replays.
    if (!source.current) {
      source.current = context.createMediaElementSource(video);
      gain.current = context.createGain();
    }
    source.current.connect(gain.current!);
    gain.current!.connect(context.destination);
    return () => {
      source.current?.disconnect();
      gain.current?.disconnect();
    };
  }, [context]);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const expected =
      ticksToSeconds(clip.inTicks) +
      (active ? (time - ticksToSeconds(clip.startTicks)) * clip.speed : 0);
    if (Math.abs(video.currentTime - expected) > 0.08)
      video.currentTime = Math.max(0, expected);
    video.playbackRate = clip.speed;
    video.muted = track.muted || !active;
    const duck = clip.effects
      .filter((e) => e.type === 'duck')
      .reduce(
        (db, e) =>
          db +
          (e.type === 'duck' &&
          e.ranges.some(
            (r) =>
              time * 705600000 >= r.startTicks && time * 705600000 < r.endTicks,
          )
            ? e.gainDb
            : 0),
        0,
      );
    if (gain.current)
      gain.current.gain.value =
        10 ** ((clip.volumeDb + track.gainDb + duck) / 20);
    else
      video.volume = Math.min(1, 10 ** ((clip.volumeDb + track.gainDb) / 20));
    if (playing && active && video.paused)
      void video.play().catch((error) => {
        if (
          error instanceof DOMException &&
          ['AbortError', 'NotAllowedError'].includes(error.name)
        )
          return;
        console.error('Preview playback failed', error);
      });
    else if ((!playing || !active) && !video.paused) video.pause();
  }, [clip, track, time, playing, active]);
  return (
    <video
      ref={ref}
      src={url}
      crossOrigin="anonymous"
      preload="auto"
      playsInline
      style={
        visual
          ? {
              position: 'absolute',
              width: '100%',
              height: '100%',
              objectFit: clip.transform.crop ? 'cover' : 'contain',
              transform: `translate(${clip.transform.x}px,${clip.transform.y}px) scale(${clip.transform.scale}) rotate(${clip.transform.rotation}deg)`,
            }
          : { display: 'none' }
      }
    />
  );
}
export function Preview({
  timeline,
  assets,
  playhead,
  playing,
  seek,
  setPlaying,
}: Props) {
  const [urls, setUrls] = useState<Record<string, string>>({}),
    [context, setContext] = useState<AudioContext>(),
    [error, setError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null),
    last = useRef<number | undefined>(undefined),
    current = useRef(playhead);
  current.current = playhead;
  useEffect(() => {
    let canceled = false;
    void Promise.all(
      assets
        .filter((a) => a.proxyKey)
        .map(
          async (a) =>
            [
              a.id,
              (await api<{ url: string }>(`/assets/${a.id}/proxy-url`)).url,
            ] as const,
        ),
    )
      .then((entries) => {
        if (!canceled) setUrls(Object.fromEntries(entries));
      })
      .catch((e) => setError(String(e)));
    return () => {
      canceled = true;
    };
  }, [assets.map((a) => a.id + String(a.proxyKey)).join('|')]);
  useEffect(() => {
    if (!playing) {
      last.current = undefined;
      return;
    }
    let frame: number;
    function step(time: number) {
      const elapsed = last.current === undefined ? 0 : time - last.current;
      last.current = time;
      seek(current.current + Math.round(elapsed * 705600));
      frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      last.current = undefined;
    };
  }, [playing]);
  useEffect(() => {
    const element = canvas.current,
      ctx = element?.getContext('2d');
    if (!ctx || !element) return;
    ctx.clearRect(0, 0, element.width, element.height);
    const caption = timeline.captions.find(
      (c) => c.startTicks <= playhead && c.endTicks > playhead,
    );
    if (!caption) return;
    const fontSize = Math.min(
      element.height * (caption.style === 'bold' ? 0.065 : 0.05),
      element.width * (caption.style === 'bold' ? 0.08 : 0.06),
    );
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.lineWidth = Math.max(2, fontSize * 0.08);
    ctx.strokeStyle = '#000';
    const lines: (typeof caption.words)[] = [[]];
    for (const word of caption.words) {
      const current = lines[lines.length - 1]!;
      if (
        current.length &&
        ctx.measureText([...current, word].map((w) => w.text).join(' ')).width >
          element.width * 0.9
      )
        lines.push([word]);
      else current.push(word);
    }
    lines.forEach((words, index) => {
      const text = words.map((w) => w.text).join(' '),
        y = element.height * 0.92 - (lines.length - 1 - index) * fontSize * 1.2;
      let x = (element.width - ctx.measureText(text).width) / 2;
      for (const word of words) {
        ctx.fillStyle =
          caption.style === 'bold' &&
          word.startTicks <= playhead &&
          word.endTicks > playhead
            ? '#ffd400'
            : '#fff';
        ctx.strokeText(word.text, x, y);
        ctx.fillText(word.text, x, y);
        x += ctx.measureText(word.text + ' ').width;
      }
    });
  }, [
    timeline.captions,
    playhead,
    timeline.settings.width,
    timeline.settings.height,
  ]);
  useEffect(
    () => () => {
      void context?.close();
    },
    [context],
  );
  const clips = timeline.clips.filter(
    (c) =>
      c.startTicks <= playhead && clipEnd(c, timeline.settings.fps) > playhead,
  );
  return (
    <div className="preview">
      <div
        className="preview-stage"
        style={{
          aspectRatio: `${timeline.settings.width}/${timeline.settings.height}`,
          maxWidth: `${(450 * timeline.settings.width) / timeline.settings.height}px`,
          marginInline: 'auto',
        }}
      >
        {[...timeline.tracks]
          .sort((a, b) => a.order - b.order)
          .flatMap((track) => {
            const ordered = timeline.clips
              .filter((c) => c.trackId === track.id)
              .sort((a, b) => a.startTicks - b.startTicks);
            const activeIndex = ordered.findIndex(
              (c) =>
                c.startTicks <= playhead &&
                clipEnd(c, timeline.settings.fps) > playhead,
            );
            const nextIndex = ordered.findIndex((c) => c.startTicks > playhead);
            return [activeIndex, nextIndex]
              .filter((i) => i >= 0)
              .map((index) => ({ clip: ordered[index]!, index }))
              .map(({ clip, index }) =>
                urls[clip.assetId] ? (
                  <Layer
                    key={`${track.id}-${index % 2}`}
                    clip={clip}
                    track={track}
                    url={urls[clip.assetId]!}
                    time={ticksToSeconds(playhead)}
                    playing={playing}
                    active={index === activeIndex}
                    context={context}
                  />
                ) : null,
              );
          })}
        <canvas
          ref={canvas}
          width={
            timeline.settings.width >= timeline.settings.height ? 960 : 540
          }
          height={Math.round(
            ((timeline.settings.width >= timeline.settings.height ? 960 : 540) *
              timeline.settings.height) /
              timeline.settings.width,
          )}
          className="caption-canvas"
        />
        {clips.length === 0 && (
          <span className="preview-empty">
            Move the playhead onto a clip to preview
          </span>
        )}
      </div>
      <div className="row transport">
        <button
          onClick={() => {
            if (!context) {
              const audio = new AudioContext();
              setContext(audio);
              void audio.resume();
            } else void context.resume();
            setPlaying(!playing);
          }}
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <button
          className="secondary"
          onClick={() => {
            setPlaying(false);
            seek(0);
          }}
        >
          Start
        </button>
        <output>{ticksToSeconds(playhead).toFixed(2)} s</output>
        <small className="muted">
          Proxy preview · final render is authoritative
        </small>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
