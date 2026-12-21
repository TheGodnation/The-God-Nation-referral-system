import { defineConfig } from 'vitest/config';

// Only the pure logic in src/core is tested here (no phone needed).
export default defineConfig({ test: { environment: 'node', include: ['src/__tests__/**/*.test.ts'] } });
