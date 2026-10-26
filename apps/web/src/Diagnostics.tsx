import { useState } from 'react';
import { api } from './api';
interface Data {
  assets: number;
  stages: Record<
    string,
    { done: number; failed: number; running: number; elapsedMs: number }
  >;
  renders: Record<string, number>;
  cache: { hits: number; segments: number };
  queueWaitMs: { samples: number; p95: number | null };
  segmentMs: { samples: number; p95: number | null };
  scope: string;
  recentErrors: { id: string; error: string }[];
}
export function Diagnostics({ projectId }: { projectId: string }) {
  const [data, setData] = useState<Data>(),
    [error, setError] = useState('');
  return (
    <details className="panel">
      <summary>Project diagnostics</summary>
      <button
        className="secondary"
        onClick={() =>
          void api<Data>(`/projects/${projectId}/diagnostics`)
            .then((value) => {
              setData(value);
              setError('');
            })
            .catch((e) => setError(String(e)))
        }
      >
        Refresh diagnostics
      </button>
      {data && (
        <>
          <p>
            {data.assets} assets · {data.cache.hits}/{data.cache.segments}{' '}
            cached segments
          </p>
          <p>
            Queue p95: {data.queueWaitMs.p95 ?? 'no samples'} ms · Segment p95:{' '}
            {data.segmentMs.p95 ?? 'no samples'} ms
          </p>
          <table>
            <thead>
              <tr>
                <th>Stage</th>
                <th>Done / running / failed</th>
                <th>Wall s</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(data.stages).map(([name, s]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>
                    {s.done} / {s.running} / {s.failed}
                  </td>
                  <td>{(s.elapsedMs / 1000).toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            {Object.entries(data.renders)
              .map(([status, count]) => `${status}: ${count}`)
              .join(' · ')}
          </p>
          <small>{data.scope}</small>
          {data.recentErrors.map((e) => (
            <p className="error" key={e.id}>
              {e.error}
            </p>
          ))}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </details>
  );
}
