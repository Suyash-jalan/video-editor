import { spawnSync } from 'node:child_process';
const result = spawnSync(
  process.execPath,
  [
    'node_modules/vitest/vitest.mjs',
    'run',
    'apps/api/src/media.integration.test.ts',
    'apps/worker-media/src/vision.integration.test.ts',
  ],
  {
    stdio: 'inherit',
    env: { ...process.env, RUN_MEDIA_INTEGRATION: '1' },
    windowsHide: true,
  },
);
process.exitCode = result.status ?? 1;
