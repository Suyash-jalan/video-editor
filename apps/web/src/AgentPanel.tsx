import { useEffect, useState } from 'react';
import type { AgentPlan, Timeline, Asset } from '@cutline/schema';
import type { diff } from '@cutline/timeline-engine';
import { api } from './api';
export interface DraftView {
  timeline: Timeline;
  diff: ReturnType<typeof diff>;
}
interface Run {
  id: string;
  status: string;
  prompt: string;
  provider: string;
  plan?: AgentPlan;
  draft?: Timeline;
  diff?: ReturnType<typeof diff>;
  warnings?: string[];
  error?: string;
  ops?: unknown[];
  baseSeq: number;
  options?: { referenceAssetId?: string; excludedActions?: string[] };
  shorts?: {
    id: string;
    name: string;
    reason: string;
    status: string;
    projectId?: string;
  }[];
  highlights?: {
    title: string;
    reason: string;
    startTicks: number;
    endTicks: number;
  }[];
  reference?: Record<string, unknown>;
  events: { type: string; detail: string }[];
}
export function AgentPanel({
  projectId,
  assets,
  onDraft,
  onCommitted,
}: {
  projectId: string;
  assets: Asset[];
  onDraft: (draft: DraftView | undefined) => void;
  onCommitted: () => Promise<void>;
}) {
  const [run, setRun] = useState<Run>(),
    [history, setHistory] = useState<Run[]>([]),
    [error, setError] = useState(''),
    [working, setWorking] = useState(false),
    [compare, setCompare] = useState(true);
  async function refresh() {
    setHistory(await api<Run[]>(`/projects/${projectId}/agent/runs`));
  }
  useEffect(() => {
    void refresh().catch((e) => setError(String(e)));
  }, [projectId]);
  useEffect(() => {
    if (run?.status === 'draft_ready' && run.draft && run.diff && compare)
      onDraft({ timeline: run.draft, diff: run.diff });
    else onDraft(undefined);
  }, [run, compare]);
  useEffect(() => {
    if (
      !run ||
      ['committed', 'rejected', 'failed', 'canceled', 'draft_ready'].includes(
        run.status,
      )
    )
      return;
    const timer = setInterval(
      () =>
        void api<Run>(`/agent/runs/${run.id}`)
          .then((value) => {
            setRun(value);
            void refresh();
          })
          .catch((e) => setError(String(e))),
      700,
    );
    return () => clearInterval(timer);
  }, [run?.id, run?.status]);
  async function start(form: HTMLFormElement) {
    setWorking(true);
    setError('');
    onDraft(undefined);
    try {
      const prompt = new FormData(form).get('prompt');
      const result = await api<{ runId: string }>(
        `/projects/${projectId}/agent/runs`,
        'POST',
        {
          prompt,
          options: {
            ...(new FormData(form).get('reference')
              ? { referenceAssetId: new FormData(form).get('reference') }
              : {}),
            ...(new FormData(form).has('excludeBroll')
              ? { excludedActions: ['broll'] }
              : {}),
          },
        },
      );
      setRun(await api<Run>(`/agent/runs/${result.runId}`));
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  }
  async function action(type: 'commit' | 'reject' | 'cancel') {
    if (!run) return;
    setWorking(true);
    setError('');
    try {
      await api(`/agent/runs/${run.id}/${type}`, 'POST');
      setRun(await api<Run>(`/agent/runs/${run.id}`));
      onDraft(undefined);
      if (type === 'commit') await onCommitted();
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  }
  async function shortAction(id: string, type: 'commit' | 'reject') {
    if (!run) return;
    setWorking(true);
    setError('');
    try {
      await api(`/agent/runs/${run.id}/shorts/${id}/${type}`, 'POST');
      setRun(await api<Run>(`/agent/runs/${run.id}`));
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  }
  async function excludeBroll() {
    if (!run) return;
    setWorking(true);
    setError('');
    try {
      await api(`/agent/runs/${run.id}/reject`, 'POST');
      const next = await api<{ runId: string }>(
        `/projects/${projectId}/agent/runs`,
        'POST',
        {
          prompt: run.prompt,
          options: {
            ...run.options,
            excludedActions: [
              ...new Set([...(run.options?.excludedActions ?? []), 'broll']),
            ],
          },
        },
      );
      setRun(await api<Run>(`/agent/runs/${next.runId}`));
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  }
  return (
    <section className="panel agent-panel">
      <p className="eyebrow">Edit with direction</p>
      <h3>Agent</h3>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void start(event.currentTarget);
        }}
      >
        <textarea
          name="prompt"
          aria-label="Edit instruction"
          maxLength={4000}
          rows={4}
          required
          placeholder="Tighten the first 15 seconds and remove repeated takes"
        />
        <button disabled={working}>Propose edit</button>
        <label>
          Reference footage
          <select name="reference">
            <option value="">None</option>
            {assets
              .filter((a) => a.kind === 'video')
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {String(a.meta.name ?? a.id)}
                </option>
              ))}
          </select>
        </label>
        <label>
          <input type="checkbox" name="excludeBroll" /> Exclude B-roll from this
          proposal
        </label>
      </form>
      <p className="muted">
        Default: offline rule planner. A live model requires provider
        configuration. Edits remain drafts until committed.
      </p>
      {run && (
        <article>
          <p>
            <strong>{run.status}</strong> · {run.provider}
          </p>
          {run.plan && (
            <>
              <h4>Agent Plan</h4>
              <p>{run.plan.goal}</p>
              <ol>
                {run.plan.steps.map((step) => (
                  <li key={step.id}>{step.intent.replaceAll('_', ' ')}</li>
                ))}
              </ol>
            </>
          )}
          {run.status === 'draft_ready' && (
            <>
              <p data-testid="draft-diff">
                {run.diff?.removed.length ?? 0} clips removed ·{' '}
                {run.diff?.trimmed.length ?? 0} trimmed ·{' '}
                {((run.diff?.durationDeltaTicks ?? 0) / 705600000).toFixed(2)} s
                duration change
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={compare}
                  onChange={(event) => setCompare(event.target.checked)}
                />{' '}
                Show draft timeline
              </label>
              <div className="row">
                {run.plan?.steps.some((step) => step.intent === 'broll') && (
                  <button
                    className="secondary"
                    disabled={working}
                    onClick={() => void excludeBroll()}
                  >
                    Reject B-roll change
                  </button>
                )}
                <button
                  className="secondary"
                  disabled={working}
                  onClick={() => {
                    setWorking(true);
                    void api(`/projects/${projectId}/renders`, 'POST', {
                      seq: run.baseSeq,
                      preset: 'draft-540p',
                      draftRunId: run.id,
                    })
                      .catch((e) => setError(String(e)))
                      .finally(() => setWorking(false));
                  }}
                >
                  Render draft preview
                </button>
                <button
                  disabled={working || !run.ops?.length}
                  onClick={() => void action('commit')}
                >
                  Commit draft
                </button>
                <button
                  className="secondary"
                  disabled={working}
                  onClick={() => void action('reject')}
                >
                  Reject draft
                </button>
              </div>
            </>
          )}
          {![
            'committed',
            'rejected',
            'failed',
            'canceled',
            'draft_ready',
          ].includes(run.status) && (
            <button className="secondary" onClick={() => void action('cancel')}>
              Cancel agent
            </button>
          )}
          {run.warnings?.map((warning, i) => (
            <p className="notice" key={i}>
              {warning}
            </p>
          ))}
          {run.shorts?.map((short) => (
            <section className="panel" key={short.id}>
              <h4>{short.name}</h4>
              <p>{short.reason}</p>
              <p>
                {short.status === 'committed'
                  ? 'Saved as a separate project. Use Projects to open, edit, undo, and export it.'
                  : short.status}
              </p>
              {short.status === 'draft' &&
                ['draft_ready', 'committed'].includes(run.status) && (
                  <div className="row">
                    <button
                      disabled={working}
                      onClick={() => void shortAction(short.id, 'commit')}
                    >
                      Save Short project
                    </button>
                    <button
                      className="secondary"
                      disabled={working}
                      onClick={() => void shortAction(short.id, 'reject')}
                    >
                      Reject Short
                    </button>
                  </div>
                )}
            </section>
          ))}
          {run.highlights?.map((highlight, i) => (
            <p key={i}>
              {highlight.title} ·{' '}
              {(highlight.startTicks / 705600000).toFixed(1)}–
              {(highlight.endTicks / 705600000).toFixed(1)} s ·{' '}
              {highlight.reason}
            </p>
          ))}
          {run.reference && (
            <details>
              <summary>Measured reference profile</summary>
              <pre>{JSON.stringify(run.reference, null, 2)}</pre>
            </details>
          )}
          {run.error && <p className="error">{run.error}</p>}
          <details>
            <summary>Events</summary>
            {run.events.map((event, i) => (
              <p key={i}>
                <small>
                  {event.type}: {event.detail}
                </small>
              </p>
            ))}
          </details>
        </article>
      )}
      {history.length > 0 && (
        <details>
          <summary>Run history</summary>
          {history.map((item) => (
            <button
              className="secondary"
              key={item.id}
              onClick={() =>
                void api<Run>(`/agent/runs/${item.id}`)
                  .then(setRun)
                  .catch((e) => setError(String(e)))
              }
            >
              {item.status} · {item.prompt.slice(0, 50)}
            </button>
          ))}
        </details>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
