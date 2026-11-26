import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

import { defaultLocale, locales } from './src/i18n/config';

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  // Used for canonical/hreflang URLs only. Nothing is deployed and no DNS is touched.
  site: 'https://orpadolev.com',

  // URLs have no trailing slash (/he, /en/about). `file` output (he.html, en/about.html) keeps
  // that shape on static hosting, including Cloudflare's asset handling.
  trailingSlash: 'never',
  build: { format: 'file' },

  i18n: {
    locales: [...locales],
    defaultLocale,
    routing: {
      prefixDefaultLocale: true,
      // `/` is handled by src/pages/index.astro (redirect to /he + language links).
      redirectToDefaultLocale: false,
    },
  },

  integrations: [react()],

  vite: {
    plugins: [tailwindcss()],
  },
});
