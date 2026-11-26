import type { AstroIntegration } from 'astro';

import { adminPaths } from '../lib/admin-auth';

/**
 * Injects the admin pages at `/admin/*`.
 *
 * Why injected instead of `src/pages/admin/`: with `prefixDefaultLocale: true`, Astro's i18n
 * routing answers 404 for any on-demand page whose path has no locale prefix — except routes
 * injected by an integration (`origin: "external"`, see astro/dist/core/i18n/handler.js). The
 * admin is not a localized site section, so it lives outside `/he` and `/en`.
 *
 * All admin pages render on demand (`prerender: false`) behind src/middleware.ts.
 */
export const adminRoutes = [
  { pattern: adminPaths.home, entrypoint: 'src/admin/pages/index.astro' },
  { pattern: adminPaths.signIn, entrypoint: 'src/admin/pages/login.astro' },
  { pattern: adminPaths.challenge, entrypoint: 'src/admin/pages/two-factor.astro' },
  { pattern: adminPaths.setup, entrypoint: 'src/admin/pages/two-factor-setup.astro' },
] as const;

export default function adminRoutesIntegration(): AstroIntegration {
  return {
    name: 'orpa:admin-routes',
    hooks: {
      'astro:config:setup': ({ injectRoute }) => {
        for (const route of adminRoutes) injectRoute({ ...route, prerender: false });
      },
    },
  };
}
