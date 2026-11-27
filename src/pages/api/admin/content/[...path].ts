import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { handleContentRequest } from '@/server/content/handler';

// Rendered by the Worker on each request; the middleware resolves `locals.auth` and enforces a
// full session plus same-origin writes first.
export const prerender = false;

/** /api/admin/content/* — the content API (allowlisted routes, see src/server/content/handler.ts). */
export const ALL: APIRoute = ({ request, locals }) =>
  handleContentRequest(request, locals.auth, env);
