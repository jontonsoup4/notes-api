import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['./tests/setup.ts'],
    pool: 'forks',
    maxWorkers: 2,
    testTimeout: 15000,
    coverage: { provider: 'v8', include: ['src/**/*.ts'], exclude: ['src/server.ts'] },
  },
});
