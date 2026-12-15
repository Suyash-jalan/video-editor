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
  clarification?: { question: string; options: string[] };
  alternatives?: string[];
  error?: string;
  ops?: unknown[];
  originalOps?: unknown[];
  rejectedOperationIndexes?: number[];
  dependencyRejectedIndexes?: number[];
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
function readableError(message: string) {
  try {
    const issues: unknown = JSON.parse(message);
    if (
      Array.isArray(issues) &&
      issues.some(
        (issue) =>
          Array.isArray(issue?.path) &&
          issue.path[0] === 'actions' &&
          issue.code === 'too_small',
      )
    )
      return 'The model did not return a supported edit. Background effects and colour grading are not supported. Try “Clean audio” or “Remove silences”; no changes were made.';
  } catch {
    /* Other failures already contain readable messages. */
  }
  return message;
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
    [prompt, setPrompt] = useState(''),
    [history, setHistory] = useState<Run[]>([]),
    [error, setError] = useState(''),
    [working, setWorking] = useState(false),
    [compare, setCompare] = useState(true),
    [draftRenderId, setDraftRenderId] = useState<string>(),
    [draftRender, setDraftRender] = useState<{
      status: string;
      pct?: number;
    }>(),
    [ai, setAi] = useState<{
      provider: string;
      model?: string;
      ready: boolean;
      error?: string;
    }>();
  const canCaption = assets.some((asset) => asset.capabilities?.canCaption),
    canRemoveSilence = assets.some(
      (asset) => asset.capabilities?.canRemoveSilence,
    ),
    canEdit = assets.some((asset) => asset.capabilities?.canEdit),
    requestedUnavailable =
      /caption|subtitle|filler|\bum\b|\buh\b/i.test(prompt) && !canCaption
        ? 'Captions and filler-word edits need a completed transcript.'
        : /silence|silent|pause/i.test(prompt) && !canRemoveSilence
          ? 'Silence removal is unavailable until audio analysis completes.'
          : !canEdit
            ? 'Editing becomes available after a video proxy is ready.'
            : '';
  async function refresh() {
    setHistory(await api<Run[]>(`/projects/${projectId}/agent/runs`));
  }
  useEffect(() => {
    void refresh().catch((e) => setError(String(e)));
    void api<{
      provider: string;
      model?: string;
      ready: boolean;
      error?: string;
    }>('/ai/config')
      .then(setAi)
      .catch((e) => setError(String(e)));
  }, [projectId]);
  useEffect(() => {
    if (run?.status === 'draft_ready' && run.draft && run.diff && compare)
      onDraft({ timeline: run.draft, diff: run.diff });
    else onDraft(undefined);
  }, [run, compare]);
  useEffect(() => {
    if (
      !run ||
      [
        'committed',
        'rejected',
        'failed',
        'canceled',
        'draft_ready',
        'clarification_required',
        'unsupported',
      ].includes(run.status)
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
  function unavailableFor(value: string) {
    return /caption|subtitle|filler|\bum\b|\buh\b/i.test(value) && !canCaption
      ? 'Captions and filler-word edits need a completed transcript.'
      : /silence|silent|pause/i.test(value) && !canRemoveSilence
        ? 'Silence removal is unavailable until audio analysis completes.'
        : !canEdit
          ? 'Editing becomes available after a video proxy is ready.'
          : '';
  }
  async function submitPrompt(
    value: string,
    options?: Record<string, unknown>,
  ) {
    const unavailable = unavailableFor(value);
    if (unavailable) {
      setError(unavailable);
      return;
    }
    setWorking(true);
    setError('');
    if (draftRenderId) {
      void api(`/renders/${draftRenderId}/cancel`, 'POST').catch(
        () => undefined,
      );
      setDraftRenderId(undefined);
      setDraftRender({ status: 'canceled (new draft started)' });
    }
    setPrompt(value);
    onDraft(undefined);
    try {
      const result = await api<{ runId: string }>(
        `/projects/${projectId}/agent/runs`,
        'POST',
        { prompt: value, ...(options ? { options } : {}) },
      );
      setRun(await api<Run>(`/agent/runs/${result.runId}`));
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  }
  async function start(form: HTMLFormElement) {
    const data = new FormData(form),
      reference = data.get('reference'),
      options = {
        ...(reference ? { referenceAssetId: reference } : {}),
        ...(data.has('excludeBroll') ? { excludedActions: ['broll'] } : {}),
      };
    await submitPrompt(String(data.get('prompt') ?? ''), options);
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
  async function checkExactOutput() {
    if (!run) return;
    setWorking(true);
    setError('');
    try {
      const result = await api<{ renderId: string }>(
        `/projects/${projectId}/renders`,
        'POST',
        { seq: run.baseSeq, preset: 'draft-540p', draftRunId: run.id },
      );
      setDraftRenderId(result.renderId);
      setDraftRender({ status: 'queued', pct: 0 });
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  }
  async function rejectOperation(index: number) {
    if (!run) return;
    setWorking(true);
    try {
      await api(`/agent/runs/${run.id}/operations/reject`, 'POST', { index });
      setRun(await api<Run>(`/agent/runs/${run.id}`));
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  }
  useEffect(() => {
    if (!draftRenderId) return;
    let active = true;
    const poll = async () => {
      try {
        const value = await api<{ status: string; pct: number }>(
          `/renders/${draftRenderId}`,
        );
        if (active) setDraftRender(value);
        if (active && ['done', 'failed', 'canceled'].includes(value.status))
          setDraftRenderId(undefined);
      } catch (e) {
        if (active) setError(String(e));
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 750);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [draftRenderId]);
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
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          name="prompt"
          aria-label="Edit instruction"
          maxLength={4000}
          rows={4}
          required
          placeholder="Tighten the first 15 seconds and remove repeated takes"
        />
        <button disabled={working || Boolean(requestedUnavailable)}>
          Propose edit
        </button>
        <div className="row">
          {['Clean audio', 'Remove silences', 'Add captions'].map((example) => {
            const unavailable =
              /caption/i.test(example) && !canCaption
                ? 'Transcript indexing must finish first.'
                : /silence/i.test(example) && !canRemoveSilence
                  ? 'Audio silence analysis must finish first.'
                  : !canEdit
                    ? 'A video proxy is required.'
                    : '';
            return (
              <button
                type="button"
                className="secondary"
                key={example}
                disabled={Boolean(unavailable)}
                title={unavailable || undefined}
                onClick={() => setPrompt(example)}
              >
                {example}
              </button>
            );
          })}
        </div>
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
        {ai
          ? `AI: ${ai.provider}${ai.model ? ` / ${ai.model}` : ''}. ${ai.ready ? 'Configured.' : ai.error}`
          : 'Checking AI configuration.'}{' '}
        A server API key and completed media analysis are required. Edits remain
        drafts until committed. Background replacement and colour grading are
        unavailable. Captions require a transcript.
      </p>
      {requestedUnavailable && (
        <p className="notice" role="status">
          {requestedUnavailable}
        </p>
      )}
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
          {run.clarification && (
            <section className="notice" aria-live="polite">
              <p>{run.clarification.question}</p>
              <div className="row">
                {run.clarification.options.map((option) => (
                  <button
                    key={option}
                    disabled={working}
                    onClick={() =>
                      void submitPrompt(`${run.prompt}\n${option}`, run.options)
                    }
                  >
                    {option}
                  </button>
                ))}
              </div>
            </section>
          )}
          {run.alternatives?.length ? (
            <p className="notice">Try: {run.alternatives.join(' · ')}</p>
          ) : null}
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
              <section
                className="operation-review-list"
                aria-label="Review proposed operations"
              >
                {run.originalOps?.map((operation, index) => {
                  const rejected =
                      run.rejectedOperationIndexes?.includes(index),
                    type = String(
                      (operation as { type?: unknown })?.type ??
                        'timeline edit',
                    );
                  return (
                    <div className="operation-review" key={index}>
                      <span>
                        {index + 1}. {type.replaceAll(/([A-Z])/g, ' $1')}
                      </span>
                      <button
                        className="secondary"
                        disabled={working || rejected}
                        onClick={() => void rejectOperation(index)}
                      >
                        {rejected ? 'Rejected' : 'Reject operation'}
                      </button>
                    </div>
                  );
                })}
              </section>
              {!!run.dependencyRejectedIndexes?.length && (
                <p className="notice" role="status">
                  Dependent operations were also rejected:{' '}
                  {run.dependencyRejectedIndexes
                    .map((index) => index + 1)
                    .join(', ')}
                  .
                </p>
              )}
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
                  title="FFmpeg output is authoritative; browser preview may differ in timing, crop, fades, and audio."
                  onClick={() => void checkExactOutput()}
                >
                  Check exact output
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
              {draftRender && (
                <p className="notice" role="status">
                  Draft render: {draftRender.status}
                  {draftRender.pct === undefined
                    ? ''
                    : ` · ${draftRender.pct}%`}
                </p>
              )}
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
          {run.error && <p className="error">{readableError(run.error)}</p>}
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
