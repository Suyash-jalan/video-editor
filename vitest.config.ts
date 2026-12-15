import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    maxWorkers: 4,
    env: {
      LLM_PROVIDER: 'mock',
      ASR_PROVIDER: 'mock',
      VISION_PROVIDER: 'mock',
      CUTLINE_EXPERIMENTAL_AUTONOMOUS_EDITS: 'true',
    },
    include: ['**/src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/api/src/app.ts'],
      exclude: ['**/*.test.ts'],
    },
  },
});
