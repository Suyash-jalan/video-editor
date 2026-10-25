import { Versions, type Version } from './Versions';
import { useEffect, useRef, useState } from 'react';
import type { Asset, Op, Project, Timeline, Transcript } from '@cutline/schema';
import {
  clipEnd,
  duration,
  frameTicks,
  snapToFrame,
} from '@cutline/timeline-engine';
import { api } from './api';
import { useTimeline } from './useTimeline';
import { UploadManager } from './UploadManager';
import { TimelineView } from './TimelineView';
import { Preview } from './Preview';
import { Inspector } from './Inspector';
import { Exports } from './Exports';
import { AgentPanel, type DraftView } from './AgentPanel';
export function Editor({ project }: { project: Project }) {
  const [assets, setAssets] = useState<Asset[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [playhead, setPlayhead] = useState(0),
    [playing, setPlaying] = useState(false),
    [zoom, setZoom] = useState(50),
    [error, setError] = useState(''),
    [help, setHelp] = useState(false),
    [versions, setVersions] = useState<Version[]>([]),
    [transcript, setTranscript] = useState<Transcript>(),
    [draft, setDraft] = useState<DraftView>();
  const {
      state,
      busy: committing,
      error: editError,
      change: commitChange,
      history,
      reload,
    } = useTimeline(project.id, assets),
    tick = useRef(0);
  tick.current = playhead;
  const timeline = draft?.timeline ?? state?.timeline,
    busy = committing || !!draft;
  async function change(ops: Op[]) {
    if (draft) {
      setError('Commit or reject the draft before manual editing');
      return;
    }
    return commitChange(ops);
  }
  async function refresh() {
    setAssets(await api<Asset[]>(`/projects/${project.id}/assets`));
    setVersions(await api<Version[]>(`/projects/${project.id}/versions`));
  }
  useEffect(() => {
    void refresh().catch((e) => setError(String(e)));
    const timer = setInterval(
      () => void refresh().catch((e) => setError(String(e))),
      3000,
    );
    return () => clearInterval(timer);
  }, [project.id]);
  function seek(value: number) {
    const end = timeline ? duration(timeline) : 0;
    if (value >= end && playing) setPlaying(false);
    setPlayhead(Math.max(0, Math.min(value, end)));
  }
  async function insert(asset: Asset) {
    if (!timeline || asset.durationTicks === 0) return;
    const kind =
      asset.kind === 'audio' || asset.kind === 'music' ? 'audio' : 'video';
    let track = timeline.tracks.find((t) => t.kind === kind && !t.locked);
    const ops: Op[] = [];
    if (!track) {
      track = {
        id: crypto.randomUUID(),
        kind,
        name: kind === 'audio' ? 'Audio 1' : 'Video 1',
        order: timeline.tracks.length,
        locked: false,
        muted: false,
        gainDb: 0,
      };
      ops.push({ type: 'addTrack', track });
    }
    const last = Math.max(
        0,
        ...timeline.clips
          .filter((c) => c.trackId === track!.id)
          .map((c) => clipEnd(c, timeline.settings.fps)),
      ),
      frame = frameTicks(timeline.settings.fps),
      out = Math.floor(asset.durationTicks / frame) * frame;
    ops.push({
      type: 'insertClip',
      clip: {
        id: crypto.randomUUID(),
        trackId: track.id,
        assetId: asset.id,
        startTicks: Math.max(
          last,
          snapToFrame(playhead, timeline.settings.fps),
        ),
        inTicks: 0,
        outTicks: out,
        speed: 1,
        volumeDb: 0,
        fades: { inTicks: 0, outTicks: 0 },
        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
        effects: [],
        meta: { origin: 'user' },
      },
    });
    await change(ops);
  }
  function split() {
    if (!timeline) return;
    void change(
      selected.map((clipId) => ({
        type: 'splitClip',
        clipId,
        atTicks: playhead,
        rightClipId: crypto.randomUUID(),
      })),
    );
  }
  function remove() {
    if (selected.length)
      void change(selected.map((clipId) => ({ type: 'deleteClip', clipId })));
    setSelected([]);
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (
        event.target instanceof HTMLElement &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName) ||
          event.target.isContentEditable)
      )
        return;
      const k = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && k === 'z') {
        event.preventDefault();
        void history(event.shiftKey ? 'redo' : 'undo');
      } else if (k === ' ') {
        event.preventDefault();
        setPlaying((p) => !p);
      } else if (k === 's') split();
      else if (k === 'delete' || k === 'backspace') {
        event.preventDefault();
        remove();
      } else if (k === 'k') setPlaying(false);
      else if (k === 'l') setPlaying(true);
      else if (k === 'j') {
        setPlaying(false);
        seek(tick.current - 705600000);
      } else if (k === '+' || k === '=')
        setZoom((z) => Math.min(250, z * 1.25));
      else if (k === '-') setZoom((z) => Math.max(5, z / 1.25));
      else if (k === 'i' || k === 'o') {
        const clipId = selected[0];
        if (clipId)
          void change([
            {
              type: 'trimClip',
              clipId,
              edge: k === 'i' ? 'start' : 'end',
              toTicks: tick.current,
            },
          ]);
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [selected, playhead, timeline, busy]);
  if (!timeline || !state)
    return <p role="status">{editError || 'Loading timeline…'}</p>;
  const active = timeline.clips.find((c) => c.id === selected[0]);
  return (
    <div className="editor">
      <div className="editor-bar">
        <h2>{project.name}</h2>
        <span className="badge">Saved version {state.seq}</span>
        <button disabled={busy} onClick={() => void history('undo')}>
          Undo
        </button>
        <button disabled={busy} onClick={() => void history('redo')}>
          Redo
        </button>
        <button className="secondary" onClick={() => setHelp(!help)}>
          Shortcuts
        </button>
        <button
          className="secondary"
          onClick={() => void reload().catch((e) => setError(String(e)))}
        >
          Reload timeline
        </button>
      </div>
      {(error || editError) && (
        <p className="error" role="alert">
          {error || editError}
        </p>
      )}
      {help && (
        <p className="notice">
          Space: play/pause · S: split · Delete: delete · Ctrl/Cmd+Z: undo ·
          Shift+Ctrl/Cmd+Z: redo · I/O: trim selected edge · J: step back · K:
          pause · L: play · +/−: zoom · Shift-click: multi-select
        </p>
      )}
      <div className="editor-columns">
        <aside className="panel media-sidebar">
          <UploadManager
            projectId={project.id}
            onUploaded={() => void refresh()}
          />
          <h3>Media</h3>
          {assets.length === 0 && (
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
                    { status: string }
                  >,
                )
                  .filter(([, s]) => s.status === 'running')
                  .map(([name]) => name)
                  .join(', ')}
              </small>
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
                      .then((t) => setTranscript(t[0]))
                      .catch((e) => setError(String(e)))
                  }
                >
                  Transcript
                </button>
              </div>
            </div>
          ))}
          {transcript && (
            <section>
              <h3>Transcript · {transcript.provider}</h3>
              <p className="notice">{transcript.note}</p>
              {transcript.words.map((w, i) => (
                <button
                  className="word"
                  key={i}
                  onClick={() => seek(w.startTicks)}
                >
                  {w.text}{' '}
                </button>
              ))}
            </section>
          )}
        </aside>
        <section>
          <Preview
            timeline={timeline}
            assets={assets}
            playhead={playhead}
            playing={playing}
            seek={seek}
            setPlaying={setPlaying}
          />
          <label className="seek-label">
            Playhead
            <input
              aria-label="Playhead"
              type="range"
              min={0}
              max={Math.max(
                frameTicks(timeline.settings.fps),
                duration(timeline),
              )}
              step={frameTicks(timeline.settings.fps)}
              value={playhead}
              onChange={(event) => seek(Number(event.target.value))}
            />
          </label>
        </section>
        <aside>
          <AgentPanel
            projectId={project.id}
            onDraft={setDraft}
            onCommitted={reload}
          />
          <Exports projectId={project.id} seq={state.seq} disabled={!!draft} />
          <Inspector
            clip={active}
            timeline={timeline}
            change={change}
            busy={busy}
          />
          <Versions
            projectId={project.id}
            versions={versions}
            restore={(id) => void history(`versions/${id}/restore`)}
            refresh={refresh}
            onError={setError}
          />
        </aside>
      </div>
      <div className="editor-bar">
        <button disabled={busy || !selected.length} onClick={split}>
          Split at playhead
        </button>
        <button disabled={busy || !selected.length} onClick={remove}>
          Delete selected
        </button>
        <button
          disabled={busy || !active}
          onClick={() => {
            if (active)
              void change([
                {
                  type: 'rippleDelete',
                  trackId: active.trackId,
                  startTicks: active.startTicks,
                  endTicks: clipEnd(active, timeline.settings.fps),
                },
              ]);
          }}
        >
          Ripple delete
        </button>
        <select
          aria-label="New track kind"
          defaultValue="video"
          id="new-track-kind"
        >
          <option>video</option>
          <option>broll</option>
          <option>audio</option>
          <option>music</option>
        </select>
        <button
          disabled={busy}
          onClick={() => {
            const kind = (
              document.getElementById('new-track-kind') as HTMLSelectElement
            ).value as Timeline['tracks'][number]['kind'];
            void change([
              {
                type: 'addTrack',
                track: {
                  id: crypto.randomUUID(),
                  kind,
                  name: `${kind} ${timeline.tracks.length + 1}`,
                  order: timeline.tracks.length,
                  muted: false,
                  locked: false,
                  gainDb: 0,
                },
              },
            ]);
          }}
        >
          Add track
        </button>
        <label>
          Zoom
          <input
            aria-label="Timeline zoom"
            type="range"
            min={5}
            max={250}
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
          />
        </label>
      </div>
      <TimelineView
        timeline={timeline}
        playhead={playhead}
        seek={seek}
        selected={selected}
        select={setSelected}
        change={change}
        busy={busy}
        zoom={zoom}
        draftDiff={draft?.diff}
      />
    </div>
  );
}
