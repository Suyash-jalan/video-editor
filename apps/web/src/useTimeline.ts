import { useEffect, useRef, useState } from 'react';
import { wrap, releaseProxy, type Remote } from 'comlink';
import type { Asset, Op, Timeline } from '@cutline/schema';
import type { Engine } from './engine.worker';
import { api } from './api';
export interface TimelineState {
  timeline: Timeline;
  seq: number;
}
export function useTimeline(projectId: string, assets: Asset[]) {
  const [state, setState] = useState<TimelineState>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const current = useRef<TimelineState | undefined>(undefined),
    engine = useRef<Remote<Engine> | undefined>(undefined),
    locked = useRef(false);
  function update(value: TimelineState) {
    current.current = value;
    setState(value);
  }
  async function reload() {
    update(await api<TimelineState>(`/projects/${projectId}/timeline`));
  }
  useEffect(() => {
    const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), {
        type: 'module',
      }),
      remote = wrap<Engine>(worker);
    engine.current = remote;
    void reload().catch((e) => setError(String(e)));
    return () => {
      remote[releaseProxy]();
      worker.terminate();
    };
  }, [projectId]);
  async function change(ops: Op[]) {
    if (locked.current || !current.current || !engine.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    const before = current.current;
    try {
      const optimistic = await engine.current.apply(
        before.timeline,
        ops,
        assets,
      );
      update({ ...before, timeline: optimistic.timeline });
      const committed = await api<TimelineState>(
        `/projects/${projectId}/ops`,
        'POST',
        { baseSeq: before.seq, groupId: crypto.randomUUID(), ops },
      );
      update(committed);
    } catch (reason) {
      update(before);
      setError(String(reason));
      await reload().catch((e) => setError(String(e)));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  async function history(
    action: 'undo' | 'redo' | `versions/${string}/restore`,
  ) {
    if (locked.current || !current.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      update(
        await api<TimelineState>(`/projects/${projectId}/${action}`, 'POST', {
          baseSeq: current.current.seq,
          groupId: crypto.randomUUID(),
        }),
      );
    } catch (reason) {
      setError(String(reason));
      await reload().catch((e) => setError(String(e)));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return { state, busy, error, change, history, reload };
}
