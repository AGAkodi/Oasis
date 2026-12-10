import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@oasis/shared': fileURLToPath(new URL('../packages/shared/src/index.ts', import.meta.url)),
    },
  },
  // PGlite (WASM Postgres) start-up is slow when several DB test files run in parallel.
  test: { include: ['test/**/*.test.ts'], hookTimeout: 60_000, testTimeout: 30_000 },
});
