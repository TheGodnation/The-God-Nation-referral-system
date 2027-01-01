import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // TinyASR on the server is off in tests (it would fetch its files); the tests about it turn it on, with the engine mocked.
    env: { ASR_GROUPS: 'off' },
    globals: true,
    testTimeout: 20000,
    hookTimeout: 20000,
    setupFiles: ['./src/__tests__/setup.ts'],
    fileParallelism: false,
  },
});
