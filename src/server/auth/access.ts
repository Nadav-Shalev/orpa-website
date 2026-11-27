/**
 * Access rules for on-demand routes — pure functions, shared by the middleware and API routes.
 * Server-only.
 *
 * DENY BY DEFAULT: an on-demand route that is not listed below as public, sign-in, or enrollment
 * requires a fully authenticated session (password + second factor, valid role). Routes are
 * classified by Astro's route pattern (e.g. `/admin/login`, `/api/auth/[...all]`), not by the raw
 * URL, so case or percent-encoding tricks cannot change the classification.
 */
import { adminPaths, type AuthErrorCode } from '@/lib/admin-auth';

import { can, type Permission } from './roles';
import type { AuthState, AuthStateKind } from './session';

export type RouteAccess = 'public' | 'sign-in' | 'enrollment' | 'protected';

/** On-demand routes anyone may reach. `/api/auth/[...all]` enforces its own rules (handler.ts). */
export const publicRoutes: ReadonlySet<string> = new Set([
  '/api/health',
  '/api/auth/[...all]',
  // Published CMS pages (ORPA-004). The page serves only published, non-archived content and
  // answers 404 for anything else (including non-locale prefixes) before touching the database.
  '/[locale]/[...slug]',
  // Astro's built-in error routes.
  '/404',
  '/500',
]);

/** Sign-in pages: for visitors without a full session. */
export const signInRoutes: ReadonlySet<string> = new Set([adminPaths.signIn, adminPaths.challenge]);

/** TOTP enrollment: only for a password-verified user who has not enrolled yet. */
export const enrollmentRoutes: ReadonlySet<string> = new Set([adminPaths.setup]);

export function routeAccess(routePattern: string): RouteAccess {
  if (publicRoutes.has(routePattern)) return 'public';
  if (signInRoutes.has(routePattern)) return 'sign-in';
  if (enrollmentRoutes.has(routePattern)) return 'enrollment';
  return 'protected';
}

export function isApiRoute(routePattern: string): boolean {
  return routePattern === '/api' || routePattern.startsWith('/api/');
}

export type AccessDecision =
  { type: 'allow' } | { type: 'redirect'; location: string } | { type: 'deny'; status: 401 | 403 };

/** What to do with a request to a non-public route, given the visitor's auth state. */
export function decideAccess(
  access: Exclude<RouteAccess, 'public'>,
  state: AuthStateKind,
  isApi: boolean,
): AccessDecision {
  if (state === 'forbidden') return { type: 'deny', status: 403 };

  if (access === 'sign-in') {
    if (state === 'authenticated') return { type: 'redirect', location: adminPaths.home };
    if (state === 'enrollment_required') return { type: 'redirect', location: adminPaths.setup };
    return { type: 'allow' };
  }

  if (access === 'enrollment') {
    if (state === 'enrollment_required') return { type: 'allow' };
    if (state === 'authenticated') return { type: 'redirect', location: adminPaths.home };
    return { type: 'redirect', location: adminPaths.signIn };
  }

  // protected
  if (state === 'authenticated') return { type: 'allow' };
  if (isApi) return { type: 'deny', status: state === 'anonymous' ? 401 : 403 };
  return {
    type: 'redirect',
    location: state === 'enrollment_required' ? adminPaths.setup : adminPaths.signIn,
  };
}

/**
 * Server-side permission check for API routes. Anonymous → 401; anything that is not a fully
 * authenticated session with the permission → 403.
 */
export function authorize(
  state: AuthState | undefined,
  permission: Permission,
): { ok: true } | { ok: false; status: 401 | 403 } {
  if (!state || state.kind === 'anonymous') return { ok: false, status: 401 };
  if (state.kind !== 'authenticated') return { ok: false, status: 403 };
  return can(state.user.role, permission) ? { ok: true } : { ok: false, status: 403 };
}

/** Safe (read-only) HTTP methods. */
export function isSafeMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD';
}

/**
 * CSRF / origin protection for state-changing requests: the `Origin` header must equal the
 * site's origin, and `Sec-Fetch-Site` (sent by modern browsers) must be `same-origin` when
 * present. Requests without an `Origin` header are rejected.
 */
export function isSameOriginRequest(request: Request, origin: string): boolean {
  if (request.headers.get('origin') !== origin) return false;
  const site = request.headers.get('sec-fetch-site');
  return site === null || site === 'same-origin';
}

/** Headers for every admin and auth response: never cached, never indexed, never framed. */
export const securityHeaders: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'same-origin',
};

/** Adds `securityHeaders` to a response (copying it if its headers are immutable). */
export function withSecurityHeaders(response: Response): Response {
  try {
    for (const [name, value] of Object.entries(securityHeaders)) {
      response.headers.set(name, value);
    }
    return response;
  } catch {
    const copy = new Response(response.body, response);
    for (const [name, value] of Object.entries(securityHeaders)) copy.headers.set(name, value);
    return copy;
  }
}

/** JSON response with the security headers. */
export function jsonResponse(
  status: number,
  body: object,
  init: { headers?: HeadersInit } = {},
): Response {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
  return new Response(JSON.stringify(body), { status, headers });
}

export function errorResponse(
  status: number,
  error: AuthErrorCode,
  init: { headers?: HeadersInit } = {},
): Response {
  return jsonResponse(status, { error }, init);
}

/** Response for a denied or redirected request. */
export function decisionResponse(
  decision: Exclude<AccessDecision, { type: 'allow' }>,
  isApi: boolean,
): Response {
  if (decision.type === 'redirect') {
    return withSecurityHeaders(
      new Response(null, { status: 302, headers: { location: decision.location } }),
    );
  }
  const code: AuthErrorCode = decision.status === 401 ? 'session_expired' : 'forbidden';
  if (isApi) return errorResponse(decision.status, code);
  return withSecurityHeaders(
    new Response(decision.status === 401 ? 'Unauthorized' : 'Forbidden', {
      status: decision.status,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    }),
  );
}
