import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';

import { guardRequest } from '@/server/auth/guard';

/**
 * Prerendered pages are static assets (the Worker never sees them at request time), and at build
 * time there is nothing to protect. Every on-demand route goes through the auth guard, which
 * denies by default (src/server/auth/access.ts).
 */
export const onRequest = defineMiddleware((context, next) => {
  if (context.isPrerendered) return next();
  return guardRequest(context, env, next);
});
