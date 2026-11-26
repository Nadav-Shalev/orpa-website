/// <reference types="vitest/config" />
import { getViteConfig } from 'astro/config';

// Unit and component tests. Runs through Astro's Vite config so `.astro` files and the
// Container API work. Build-output tests live in vitest.build.config.ts.
export default getViteConfig({
  test: {
    include: ['tests/unit/**/*.test.{ts,tsx}', 'tests/components/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
