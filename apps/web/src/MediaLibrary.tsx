import { useState } from 'react';
import type { Asset, Op, Timeline, Transcript } from '@cutline/schema';
import { clipEnd } from '@cutline/timeline-engine';
import { api } from './api';
import { UploadManager } from './UploadManager';
interface Scene {
  id: string;
  assetId: string;
  startTicks: number;
  endTicks: number;
  description: string;
  visionProvider?: string;
}
export function MediaLibrary({
  projectId,
  assets,
  timeline,
  busy,
  insert,
  refresh,
  seek,
  change,
  onTranscript,
}: {
  projectId: string;
  assets: Asset[];
  timeline: Timeline;
  busy: boolean;
  insert: (a: Asset) => Promise<void>;
  refresh: () => Promise<void>;
  seek: (tick: number) => void;
  change: (ops: Op[]) => Promise<void>;
  onTranscript: (t: Transcript) => void;
}) {
  const [transcript, setTranscript] = useState<Transcript>(),
    [scenes, setScenes] = useState<Scene[]>([]),
    [range, setRange] = useState<[number, number]>(),
    [limit, setLimit] = useState(500),
    [error, setError] = useState('');
  function sourceSeek(assetId: string, tick: number) {
    const clip = timeline.clips.find(
      (c) => c.assetId === assetId && c.inTicks <= tick && c.outTicks > tick,
    );
    if (clip) {
      seek(clip.startTicks + Math.round((tick - clip.inTicks) / clip.speed));
      setError('');
    } else
      setError(
        'This source moment is not in the current timeline. Insert or extend its clip first.',
      );
  }
  async function removeWords() {
    if (!transcript || !range) return;
    const [from, to] = [Math.min(...range), Math.max(...range)],
      start = transcript.words[from]!.startTicks,
      end = transcript.words[to]!.endTicks,
      primary = timeline.tracks.find((t) => t.kind === 'video');
    const ranges = timeline.clips
      .filter(
        (c) =>
          c.assetId === transcript.assetId &&
          c.trackId === primary?.id &&
          c.inTicks < end &&
          c.outTicks > start,
      )
      .map((c) => ({
        startTicks:
          c.startTicks +
          Math.round((Math.max(start, c.inTicks) - c.inTicks) / c.speed),
        endTicks: Math.min(
          clipEnd(c, timeline.settings.fps),
          c.startTicks +
            Math.round((Math.min(end, c.outTicks) - c.inTicks) / c.speed),
        ),
      }));
    if (!ranges.length) {
      setError('Selected words do not occur on the primary video track');
      return;
    }
    await change(
      ranges
        .sort((a, b) => b.startTicks - a.startTicks)
        .map((r) => ({ type: 'rippleDelete', ...r })),
    );
    setRange(undefined);
  }
  return (
    <aside className="panel media-sidebar">
      <UploadManager projectId={projectId} onUploaded={() => void refresh()} />
      <h3>Media</h3>
      {!assets.length && (
        <p className="muted">Upload footage to build your first edit.</p>
      )}
      {assets.map((asset) => (
        <div className="asset" key={asset.id}>
          <strong>{String(asset.meta.name ?? asset.id)}</strong>
          <small>
            {asset.status} ·{' '}
            {Object.entries(
              (asset.meta.stages ?? {}) as Record<
                string,
                { status: string; error?: string }
              >,
            )
              .filter(([, s]) => s.status === 'running')
              .map(([name]) => name)
              .join(', ')}
          </small>
          {asset.warnings?.map((warning) => (
            <div className="asset-warning" role="status" key={warning.stage}>
              <small className="error">
                {warning.stage}: {warning.message}
              </small>
              <button
                className="secondary"
                disabled={busy}
                title={
                  warning.retryable
                    ? 'Retry this analysis stage'
                    : 'Check provider credentials, then retry'
                }
                onClick={() =>
                  void api(
                    `/assets/${asset.id}/stages/${warning.stage}/retry`,
                    'POST',
                  )
                    .then(refresh)
                    .catch((e) => setError(String(e)))
                }
              >
                Retry {warning.stage}
              </button>
            </div>
          ))}
          {asset.license && (
            <small>
              License: {asset.license.name} · {asset.license.attribution}
            </small>
          )}
          <div className="row">
            <button
              disabled={busy || !asset.durationTicks}
              onClick={() => void insert(asset)}
            >
              Insert
            </button>
            <button
              className="secondary"
              onClick={() =>
                void api<Transcript[]>(`/assets/${asset.id}/transcript`)
                  .then((items) => {
                    setTranscript(items[0]);
                    setRange(undefined);
                    setLimit(500);
                    if (items[0]) onTranscript(items[0]);
                  })
                  .catch((e) => setError(String(e)))
              }
            >
              Transcript
            </button>
            <button
              className="secondary"
              onClick={() =>
                void api<Scene[]>(`/assets/${asset.id}/scenes`)
                  .then(setScenes)
                  .catch((e) => setError(String(e)))
              }
            >
              Scenes
            </button>
            {['ready', 'failed'].includes(asset.status) && (
              <button
                className="secondary"
                onClick={() =>
                  void api(`/assets/${asset.id}/reanalyze`, 'POST')
                    .then(refresh)
                    .catch((e) => setError(String(e)))
                }
              >
                Reanalyze with current AI
              </button>
            )}
            {asset.status === 'failed' && (
              <button
                className="secondary"
                onClick={() =>
                  void api(`/assets/${asset.id}/retry`, 'POST')
                    .then(refresh)
                    .catch((e) => setError(String(e)))
                }
              >
                Retry indexing
              </button>
            )}
          </div>
        </div>
      ))}
      {transcript && (
        <section>
          <h3>Transcript · {transcript.provider}</h3>
          <p className="notice">{transcript.note}</p>
          <small>Click to seek. Shift-click selects a word range.</small>
          {transcript.words.slice(0, limit).map((word, index) => (
            <button
              className="word"
              aria-pressed={
                !!range &&
                index >= Math.min(...range) &&
                index <= Math.max(...range)
              }
              key={index}
              onClick={(event) => {
                setRange(
                  event.shiftKey && range ? [range[0], index] : [index, index],
                );
                sourceSeek(transcript.assetId, word.startTicks);
              }}
            >
              {word.text}{' '}
            </button>
          ))}
          {transcript.words.length > limit && (
            <button className="secondary" onClick={() => setLimit(limit + 500)}>
              Show more words
            </button>
          )}
          {range && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                void removeWords().catch((e) => setError(String(e)))
              }
            >
              Ripple delete selected words
            </button>
          )}
        </section>
      )}
      {scenes.length > 0 && (
        <details open>
          <summary>Scenes ({scenes.length})</summary>
          {scenes.slice(0, 100).map((scene) => (
            <button
              className="secondary"
              key={scene.id}
              onClick={() => sourceSeek(scene.assetId, scene.startTicks)}
            >
              {(scene.startTicks / 705600000).toFixed(1)}–
              {(scene.endTicks / 705600000).toFixed(1)} s ·{' '}
              {scene.description || 'Scene boundary'}{' '}
              {scene.visionProvider && `(${scene.visionProvider})`}
            </button>
          ))}
          {scenes.length > 100 && <small>Showing first 100 scenes.</small>}
        </details>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </aside>
  );
}
