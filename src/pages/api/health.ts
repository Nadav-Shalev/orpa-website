import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { handleHealthCheck } from '@/server/health';

// Rendered by the Worker on each request; every page stays prerendered.
export const prerender = false;

/** GET /api/health — read-only liveness check of the Worker and its D1 binding. */
export const GET: APIRoute = () => handleHealthCheck(env);
