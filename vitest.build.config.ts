import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// Build-output tests: inspect the generated HTML in dist/. Run after `npm run build`.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['tests/build/**/*.test.ts'],
    environment: 'node',
  },
});
