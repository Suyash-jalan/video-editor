import { spawnSync } from 'node:child_process';
const result = spawnSync(
  process.execPath,
  [
    'node_modules/vitest/vitest.mjs',
    'run',
    'apps/api/src/agent.integration.test.ts',
  ],
  {
    stdio: 'inherit',
    env: { ...process.env, RUN_AGENT_INTEGRATION: '1' },
    windowsHide: true,
  },
);
process.exitCode = result.status ?? 1;
