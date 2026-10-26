import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    maxWorkers: 4,
    include: ['**/src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/api/src/app.ts'],
      exclude: ['**/*.test.ts'],
    },
  },
});
