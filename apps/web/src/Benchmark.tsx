import { useState } from 'react';
import { wrap, releaseProxy } from 'comlink';
import { emptyTimeline, type Asset, type Op } from '@cutline/schema';
import type { Engine } from './engine.worker';
export function Benchmark() {
  const [result, setResult] = useState<unknown>(),
    [running, setRunning] = useState(false);
  async function run() {
    setRunning(true);
    setResult(undefined);
    const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), {
        type: 'module',
      }),
      engine = wrap<Engine>(worker);
    try {
      const timeline = emptyTimeline('benchmark'),
        asset: Asset = {
          id: 'asset',
          projectId: 'benchmark',
          kind: 'video',
          storageKey: 'fixture',
          durationTicks: 705600000 * 60,
          hasAudio: true,
          status: 'ready',
          source: 'upload',
          checksum: 'fixture',
          meta: {},
        };
      timeline.tracks.push({
        id: 'v',
        kind: 'video',
        name: 'Video',
        order: 0,
        muted: false,
        locked: false,
        gainDb: 0,
      });
      timeline.clips.push({
        id: 'c',
        assetId: asset.id,
        trackId: 'v',
        startTicks: 0,
        inTicks: 0,
        outTicks: asset.durationTicks,
        speed: 1,
        volumeDb: 0,
        fades: { inTicks: 0, outTicks: 0 },
        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
        effects: [],
        meta: { origin: 'user' },
      });
      await engine.apply(timeline, [], [asset]);
      const results = [];
      for (const count of [500, 2000]) {
        const longTasks: number[] = [],
          frames: number[] = [];
        let prior = performance.now(),
          raf: number;
        const observer = PerformanceObserver.supportedEntryTypes.includes(
          'longtask',
        )
          ? new PerformanceObserver((list) =>
              longTasks.push(...list.getEntries().map((e) => e.duration)),
            )
          : undefined;
        observer?.observe({ entryTypes: ['longtask'] });
        function frame(now: number) {
          frames.push(now - prior);
          prior = now;
          raf = requestAnimationFrame(frame);
        }
        raf = requestAnimationFrame(frame);
        const ops: Op[] = Array.from({ length: count }, (_, i) =>
          i % 3 === 0
            ? {
                type: 'setClipProps',
                clipId: 'c',
                props: { volumeDb: -(i % 24) },
              }
            : i % 3 === 1
              ? {
                  type: 'updateTrack',
                  trackId: 'v',
                  props: { muted: i % 2 === 0 },
                }
              : {
                  type: 'addMarker',
                  marker: {
                    id: `m-${i}`,
                    timeTicks: i * 23520000,
                    label: `Marker ${i}`,
                  },
                },
        );
        const start = performance.now();
        await engine.apply(timeline, ops, [asset]);
        const applyMs = performance.now() - start;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        cancelAnimationFrame(raf);
        observer?.disconnect();
        results.push({
          ops: count,
          applyMs,
          maxMainThreadLongTaskMs: observer ? Math.max(0, ...longTasks) : null,
          droppedFrames: frames.reduce(
            (sum, ms) => sum + Math.max(0, Math.round(ms / (1000 / 60)) - 1),
            0,
          ),
          framesObserved: frames.length,
        });
      }
      setResult({
        timestamp: new Date().toISOString(),
        userAgent: navigator.userAgent,
        results,
      });
    } catch (error) {
      setResult({ error: String(error) });
    } finally {
      engine[releaseProxy]();
      worker.terminate();
      setRunning(false);
    }
  }
  return (
    <main>
      <h1>Timeline worker benchmark</h1>
      <p>
        500 and 2,000 mixed operations through the production Comlink worker.
        Measures main-thread long tasks and animation frame intervals; this page
        does not stress every editor DOM interaction.
      </p>
      <button disabled={running} onClick={() => void run()}>
        {running ? 'Running…' : 'Run benchmark'}
      </button>
      <pre data-testid="benchmark-result">
        {result ? JSON.stringify(result, null, 2) : ''}
      </pre>
    </main>
  );
}
