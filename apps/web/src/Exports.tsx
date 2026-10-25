import { useEffect, useState } from 'react';
import { api } from './api';
interface ExportRow {
  id: string;
  status: string;
  pct: number;
  preset: string;
  error?: string;
  segments: { status: string; cached: boolean }[];
}
export function Exports({
  projectId,
  seq,
  disabled = false,
}: {
  projectId: string;
  seq: number;
  disabled?: boolean;
}) {
  const [renders, setRenders] = useState<ExportRow[]>([]),
    [error, setError] = useState(''),
    [starting, setStarting] = useState(false);
  const refresh = async () =>
    setRenders(await api<ExportRow[]>(`/projects/${projectId}/renders`));
  useEffect(() => {
    void refresh().catch((e) => setError(String(e)));
    const interval = setInterval(
      () => void refresh().catch((e) => setError(String(e))),
      1500,
    );
    return () => clearInterval(interval);
  }, [projectId]);
  async function download(id: string) {
    try {
      const { url } = await api<{ url: string }>(`/renders/${id}/download-url`);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'cutline.mp4';
      anchor.target = '_blank';
      anchor.rel = 'noopener';
      anchor.click();
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <section className="panel exports">
      <h3>Export</h3>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setStarting(true);
          setError('');
          const preset = new FormData(event.currentTarget).get('preset');
          void api(`/projects/${projectId}/renders`, 'POST', { seq, preset })
            .then(refresh)
            .catch((e) => setError(String(e)))
            .finally(() => setStarting(false));
        }}
      >
        <select name="preset" aria-label="Export preset">
          <option value="draft-540p">Draft · 540p</option>
          <option value="youtube-1080p">YouTube · 1080p</option>
          <option value="shorts-1080x1920">Shorts · 1080 × 1920</option>
        </select>
        <button disabled={starting || disabled}>
          {starting ? 'Queuing…' : 'Export timeline'}
        </button>
      </form>
      {renders.map((render) => (
        <article key={render.id} className="export-item">
          <strong>
            {render.preset} · {render.status}
          </strong>
          <progress max={100} value={render.pct} />
          <small>
            {render.segments.filter((s) => s.status === 'done').length}/
            {render.segments.length} video segments ·{' '}
            {render.segments.filter((s) => s.cached).length} cached
          </small>
          {render.status === 'done' ? (
            <button onClick={() => void download(render.id)}>
              Download MP4
            </button>
          ) : ['queued', 'running'].includes(render.status) ? (
            <button
              className="secondary"
              onClick={() =>
                void api(`/renders/${render.id}/cancel`, 'POST')
                  .then(refresh)
                  .catch((e) => setError(String(e)))
              }
            >
              Cancel export
            </button>
          ) : null}
          {render.error && <p className="error">{render.error}</p>}
        </article>
      ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
