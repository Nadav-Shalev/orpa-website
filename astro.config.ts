import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

import { defaultLocale, locales } from './src/i18n/config';
import adminRoutes from './src/integrations/admin-routes';
import trailingSlashRedirects from './src/integrations/trailing-slash-redirects';

// Test harness only (tests/runtime/global-setup.ts): run `astro preview` against a temporary
// local D1 directory instead of .wrangler/state. Unset in normal use.
const persistDir = process.env.ORPA_D1_PERSIST_DIR;

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  // Used for canonical/hreflang URLs only. Nothing is deployed and no DNS is touched.
  site: 'https://orpadolev.com',

  // URLs have no trailing slash (/he, /en/about). `file` output (he.html, en/about.html) keeps
  // that shape on Cloudflare's static asset handling.
  trailingSlash: 'never',
  build: { format: 'file' },

  // Pages stay prerendered (default static output); only routes that export
  // `prerender = false` (API endpoints) run in the Worker.
  // Skipped when Vitest loads this config (unit/component tests via getViteConfig): the
  // Cloudflare Vite plugin tries to run Vitest's runner inside workerd and fails at startup.
  // D1 and the Worker runtime are tested by `test:db` and `test:runtime` instead.
  adapter: process.env.VITEST
    ? undefined
    : cloudflare({
        // No image optimization and no IMAGES binding yet; the image strategy is ORPA-005's call.
        imageService: 'passthrough',
        ...(persistDir ? { persistState: { path: persistDir } } : {}),
      }),
  // Sessions are unused. Disabling them stops the adapter from adding a SESSION KV binding that a
  // future deploy would auto-provision. Better Auth (ORPA-003) stores its sessions in D1.
  session: false,

  // `/` always goes to the Hebrew home (owner decision, 2026-11-26). 302 so the behaviour can
  // change later without browsers caching it. Emitted to `_redirects` by the adapter.
  redirects: {
    '/': { status: 302, destination: `/${defaultLocale}` },
  },

  i18n: {
    locales: [...locales],
    defaultLocale,
    routing: {
      prefixDefaultLocale: true,
      // `/` is handled by the `redirects` entry above.
      redirectToDefaultLocale: false,
    },
  },

  // `adminRoutes` injects the on-demand /admin pages (outside locale routing, see the file).
  integrations: [react(), adminRoutes(), trailingSlashRedirects(locales)],

  vite: {
    plugins: [tailwindcss()],
  },
});
