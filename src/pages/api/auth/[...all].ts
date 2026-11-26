import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { handleAuthRequest } from '@/server/auth/handler';

// Rendered by the Worker on each request.
export const prerender = false;

/** /api/auth/* — allowlisted authentication endpoints (see src/server/auth/handler.ts). */
export const ALL: APIRoute = ({ request }) => handleAuthRequest(request, env);
