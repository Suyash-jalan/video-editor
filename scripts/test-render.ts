import { spawnSync } from 'node:child_process';
const result = spawnSync(
  process.execPath,
  [
    'node_modules/vitest/vitest.mjs',
    'run',
    'packages/render-graph',
    'apps/worker-media/src/render.smoke.test.ts',
    'apps/worker-media/src/render.edges.test.ts',
  ],
  {
    stdio: 'inherit',
    env: { ...process.env, RUN_RENDER_SMOKE: '1' },
    windowsHide: true,
  },
);
process.exitCode = result.status ?? 1;
