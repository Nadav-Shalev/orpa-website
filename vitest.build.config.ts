import { defineConfig } from 'vitest/config';

// Build-output tests: inspect the generated HTML in dist/. Run after `npm run build`.
export default defineConfig({
  test: {
    include: ['tests/build/**/*.test.ts'],
    environment: 'node',
  },
});
