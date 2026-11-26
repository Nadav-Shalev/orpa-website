import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// D1 integration tests. Each test file applies the real migrations (wrangler CLI) to a fresh,
// disposable local database in the OS temp directory and talks to it through Miniflare
// (`getPlatformProxy`). Never touches .wrangler/ or any remote database.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['tests/db/**/*.test.ts'],
    environment: 'node',
    // One workerd instance at a time keeps the suite predictable on Windows.
    fileParallelism: false,
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
