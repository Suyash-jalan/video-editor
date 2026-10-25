import { useEffect, useState } from 'react';
import type { Asset, Transcript } from '@cutline/schema';
import { api } from './api';
import { UploadManager } from './UploadManager';
export function Library({ projectId }: { projectId: string }) {
  const [assets, setAssets] = useState<Asset[]>([]),
    [selected, setSelected] = useState<Asset>(),
    [url, setUrl] = useState(''),
    [transcript, setTranscript] = useState<Transcript>(),
    [error, setError] = useState('');
  async function refresh() {
    try {
      setAssets(await api<Asset[]>(`/projects/${projectId}/assets`));
      setError('');
    } catch (e) {
      setError(String(e));
    }
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    let socket: WebSocket | undefined,
      reconnect: ReturnType<typeof setTimeout> | undefined,
      stopped = false;
    const connect = () => {
      const url = new URL(`/api/projects/${projectId}/events`, location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(url);
      socket.onmessage = () => void refresh();
      socket.onclose = () => {
        if (!stopped) reconnect = setTimeout(connect, 2000);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearInterval(timer);
      clearTimeout(reconnect);
      socket?.close();
    };
  }, [projectId]);
  async function select(asset: Asset) {
    setSelected(asset);
    setError('');
    setUrl('');
    setTranscript(undefined);
    try {
      if (asset.proxyKey)
        setUrl(
          (await api<{ url: string }>(`/assets/${asset.id}/proxy-url`)).url,
        );
      setTranscript(
        (await api<Transcript[]>(`/assets/${asset.id}/transcript`))[0],
      );
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <div className="workspace">
      <aside className="panel library">
        <UploadManager
          projectId={projectId}
          onUploaded={() => void refresh()}
        />
        <h3>Media library</h3>
        {assets.length === 0 ? (
          <p className="muted">
            Upload your first recording to begin indexing.
          </p>
        ) : (
          assets.map((asset) => (
            <button
              key={asset.id}
              className={`asset ${selected?.id === asset.id ? 'selected' : ''}`}
              onClick={() => void select(asset)}
            >
              <strong>{String(asset.meta.name ?? asset.id)}</strong>
              <span>
                {asset.kind} · {asset.status}
              </span>
              <small>
                {Object.entries(
                  (asset.meta.stages ?? {}) as Record<
                    string,
                    { status: string; error?: string }
                  >,
                ).map(([stage, state]) => (
                  <span
                    className={state.status === 'failed' ? 'error' : ''}
                    key={stage}
                  >
                    {stage}: {state.status}
                    {state.error ? ` — ${state.error}` : ''}
                    <br />
                  </span>
                ))}
              </small>
            </button>
          ))
        )}
      </aside>
      <section className="panel viewer">
        <div className="row">
          <h2>
            {selected
              ? String(selected.meta.name ?? 'Selected media')
              : 'Media preview'}
          </h2>
          <span className="badge">Upload & indexing</span>
        </div>
        {url ? (
          <video key={url} src={url} controls preload="metadata" />
        ) : (
          <div className="empty">
            {selected
              ? 'Proxy is still processing. Select the asset again when proxy is done.'
              : 'Select an asset to preview its proxy.'}
          </div>
        )}
        <h3>Transcript</h3>
        {transcript ? (
          <>
            <p className="notice">
              Provider: {transcript.provider}
              {transcript.note ? ` · ${transcript.note}` : ''}
            </p>
            <p className="transcript">
              {transcript.words.length
                ? transcript.words.map((word, i) => (
                    <button
                      className="word"
                      key={i}
                      onClick={() => {
                        const video = document.querySelector('video');
                        if (video)
                          video.currentTime = word.startTicks / 705600000;
                      }}
                    >
                      {word.text}{' '}
                    </button>
                  ))
                : 'No transcript words available.'}
            </p>
          </>
        ) : (
          <p className="muted">
            The transcript appears after the transcription stage completes.
          </p>
        )}
        <p className="muted">
          Timeline editing and export are still under development.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
