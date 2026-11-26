import type { APIRoute } from 'astro';

import { handleAccessCheck } from '@/server/auth/access-check';

// Rendered by the Worker on each request; the middleware resolves `locals.auth` first.
export const prerender = false;

/** GET /api/admin/access-check — admin-only authorization probe (no user data). */
export const GET: APIRoute = ({ locals }) => handleAccessCheck(locals.auth);
