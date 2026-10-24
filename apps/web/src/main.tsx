import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { healthSchema, type Health } from '@cutline/schema';
import './style.css';

function App() {
  const [health, setHealth] = useState<Health>();
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(true);
  async function refresh() {
    setChecking(true);
    try {
      const response = await fetch('/api/ready', {
        signal: AbortSignal.timeout(10000),
      });
      const result = healthSchema.parse(await response.json());
      setHealth(result);
      setError('');
    } catch (reason) {
      setHealth(undefined);
      setError(reason instanceof Error ? reason.message : 'API unavailable');
    } finally {
      setChecking(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  return (
    <main>
      <header>
        <a href="/" aria-label="Cutline home">
          <span className="logo">c/</span> cutline
        </a>
        <span className="badge">Phase 0 · Foundations</span>
      </header>
      <section className="intro">
        <p className="eyebrow">Your story. Your timeline.</p>
        <h1>
          Every great edit
          <br />
          starts with a foundation.
        </h1>
        <p className="description">
          A video editor that turns your direction into an editable timeline.
          This development screen checks the local services powering the editor.
        </p>
      </section>
      <section className="panel" aria-labelledby="status-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Development environment</p>
            <h2 id="status-title">Service readiness</h2>
          </div>
          <button onClick={() => void refresh()} disabled={checking}>
            {checking ? 'Checking…' : 'Check again'}
          </button>
        </div>
        <div role="status" aria-live="polite">
          {error ? (
            <p className="error">Cannot reach API: {error}</p>
          ) : health ? (
            <>
              <p className={health.status === 'ok' ? 'success' : 'error'}>
                {health.status === 'ok'
                  ? 'All dependencies are ready.'
                  : 'Some dependencies need attention.'}
              </p>
              <ul>
                {Object.entries(health.checks).map(([name, check]) => (
                  <li key={name}>
                    <span className={`dot ${check.ok ? 'ready' : ''}`} />
                    <strong>{name}</strong>
                    <span>{check.ok ? 'Ready' : 'Unavailable'}</span>
                    {check.detail && <small>{check.detail}</small>}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Checking dependencies…</p>
          )}
        </div>
      </section>
      <footer>
        Editor, uploads, AI planning, and exports are scheduled for later
        phases. <code>pnpm run doctor</code> shows setup instructions.
      </footer>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
