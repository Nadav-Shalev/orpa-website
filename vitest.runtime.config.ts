import { defineConfig } from 'vitest/config';

// Runtime tests: start `astro preview` (the built Worker on workerd, with Cloudflare's asset
// handling and _redirects) and check real HTTP responses. Run `npm run build` first.
export default defineConfig({
  test: {
    include: ['tests/runtime/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/runtime/global-setup.ts'],
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
