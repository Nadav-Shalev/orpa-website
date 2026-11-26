/**
 * Request guard for every on-demand route, called by src/middleware.ts. Server-only.
 *
 * Public routes pass through untouched. Every other on-demand route — admin pages, admin APIs,
 * and anything added later that is not explicitly listed in access.ts — gets the visitor's auth
 * state (`locals.auth`), an access decision (deny by default), CSRF protection for
 * state-changing API requests, and no-store / noindex / anti-framing headers.
 */
import { DatabaseUnavailableError } from '@/server/db/client';

import {
  decideAccess,
  decisionResponse,
  errorResponse,
  isApiRoute,
  isSafeMethod,
  isSameOriginRequest,
  routeAccess,
  withSecurityHeaders,
} from './access';
import { AuthConfigurationError } from './config';
import { getAuthContext, getAuthState, type AuthState } from './session';

export interface GuardContext {
  request: Request;
  /** Astro's matched route pattern, e.g. `/admin/login`. */
  routePattern: string;
  locals: { auth?: AuthState };
}

export async function guardRequest(
  context: GuardContext,
  env: unknown,
  next: () => Promise<Response>,
): Promise<Response> {
  const access = routeAccess(context.routePattern);
  if (access === 'public') return next();
  const isApi = isApiRoute(context.routePattern);

  let state: AuthState;
  let origin: string;
  try {
    const { auth, config } = getAuthContext(env);
    origin = config.origin;
    state = await getAuthState(auth, context.request.headers);
  } catch (error) {
    if (error instanceof AuthConfigurationError || error instanceof DatabaseUnavailableError) {
      console.error(`[auth] unavailable: ${error.message}`);
    } else {
      console.error(`[auth] guard failed: ${error instanceof Error ? error.name : 'unknown'}`);
    }
    return isApi
      ? errorResponse(503, 'unavailable')
      : withSecurityHeaders(
          new Response('Service unavailable', {
            status: 503,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          }),
        );
  }

  if (isApi && !isSafeMethod(context.request.method)) {
    if (!isSameOriginRequest(context.request, origin)) return errorResponse(403, 'forbidden');
  }

  context.locals.auth = state;
  const decision = decideAccess(access, state.kind, isApi);
  if (decision.type !== 'allow') return decisionResponse(decision, isApi);
  return withSecurityHeaders(await next());
}
