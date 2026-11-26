/**
 * The only entry point from the browser to Better Auth (`/api/auth/*`). Server-only.
 *
 * Better Auth exposes many endpoints (sign-up, profile updates, password reset, 2FA disable, …).
 * This wrapper forwards only an allowlist, and only in the right session state, after checking
 * the origin, the JSON body (exact keys), and the rate limits. It forwards a REBUILT request
 * (canonical URL, minimal headers, filtered cookies) and returns a minimal response: never a
 * session token or a user record. Everything else answers 404.
 */
import { DatabaseUnavailableError } from '@/server/db/client';
import {
  adminPaths,
  type AdminPath,
  type AuthErrorCode,
  isEnrollmentResponse,
} from '@/lib/admin-auth';

import { errorResponse, isSameOriginRequest, jsonResponse } from './access';
import { AUTH_BASE_PATH } from './auth';
import { AuthConfigurationError } from './config';
import { hitAll, type RateLimitRule } from './limiter';
import { getAuthContext, getAuthState, type AuthStateKind } from './session';

/** Largest accepted request body (bytes). */
export const MAX_BODY_BYTES = 4096;

const WINDOW_15_MIN = 15 * 60;

/** Rate limits, per 15 minutes. Exported for tests. */
export const rateLimits = {
  signInPerIp: { scope: 'sign-in:ip', windowSeconds: WINDOW_15_MIN, max: 20 },
  signInPerEmail: { scope: 'sign-in:email', windowSeconds: WINDOW_15_MIN, max: 10 },
  secondFactorPerIp: { scope: 'second-factor:ip', windowSeconds: WINDOW_15_MIN, max: 20 },
  enrollPerIp: { scope: 'enroll:ip', windowSeconds: WINDOW_15_MIN, max: 10 },
} satisfies Record<string, RateLimitRule>;

type EndpointName =
  | 'sign-in/email'
  | 'sign-out'
  | 'two-factor/enable'
  | 'two-factor/verify-totp'
  | 'two-factor/verify-backup-code';

interface FieldSpec {
  minLength: number;
  maxLength: number;
}

interface EndpointSpec {
  /** Exact body keys (all required, nothing else accepted). */
  fields: Readonly<Record<string, FieldSpec>>;
}

const email: FieldSpec = { minLength: 3, maxLength: 320 };
const password: FieldSpec = { minLength: 1, maxLength: 128 };
const code: FieldSpec = { minLength: 1, maxLength: 64 };

/** The allowlist. Any other path under /api/auth answers 404. */
export const endpoints: Readonly<Record<EndpointName, EndpointSpec>> = {
  'sign-in/email': { fields: { email, password } },
  'sign-out': { fields: {} },
  'two-factor/enable': { fields: { password } },
  'two-factor/verify-totp': { fields: { code } },
  'two-factor/verify-backup-code': { fields: { code } },
};

function isEndpointName(value: string): value is EndpointName {
  return Object.hasOwn(endpoints, value);
}

/** The endpoint name for a raw request URL, or `null` (also for encoded or odd-looking paths). */
export function matchEndpoint(url: string): EndpointName | null {
  const { pathname } = new URL(url);
  if (pathname.includes('%') || pathname.includes('//')) return null;
  const prefix = `${AUTH_BASE_PATH}/`;
  if (!pathname.startsWith(prefix)) return null;
  const name = pathname.slice(prefix.length);
  return isEndpointName(name) ? name : null;
}

type BodyResult =
  { ok: true; body: Record<string, string> } | { ok: false; status: number; error: AuthErrorCode };

/** Reads a small JSON object body with exactly the expected string fields. */
export async function readBody(request: Request, spec: EndpointSpec): Promise<BodyResult> {
  const invalid: BodyResult = { ok: false, status: 400, error: 'invalid_request' };
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^application\/json(\s*;|$)/i.test(contentType)) return invalid;

  const declaredLength = Number(request.headers.get('content-length') ?? '0');
  if (declaredLength > MAX_BODY_BYTES)
    return { ok: false, status: 413, error: 'payload_too_large' };
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: 'payload_too_large' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return invalid;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return invalid;

  const record = parsed as Record<string, unknown>;
  const expected = Object.keys(spec.fields);
  const received = Object.keys(record);
  if (received.length !== expected.length || received.some((key) => !(key in spec.fields))) {
    return invalid;
  }
  const body: Record<string, string> = {};
  for (const [key, field] of Object.entries(spec.fields)) {
    const value = record[key];
    if (
      typeof value !== 'string' ||
      value.length < field.minLength ||
      value.length > field.maxLength
    ) {
      return invalid;
    }
    body[key] = value;
  }
  return { ok: true, body };
}

/** The visitor's IP as set by Cloudflare (`CF-Connecting-IP`), or a shared fallback bucket. */
export function clientIp(request: Request): string {
  const value = request.headers.get('cf-connecting-ip')?.trim() ?? '';
  return /^[0-9a-fA-F.:]{2,45}$/.test(value) ? value.toLowerCase() : 'unknown';
}

function rateLimitChecks(name: EndpointName, request: Request, body: Record<string, string>) {
  const ip = clientIp(request);
  switch (name) {
    case 'sign-in/email':
      return [
        { rule: rateLimits.signInPerIp, value: ip },
        { rule: rateLimits.signInPerEmail, value: (body.email ?? '').trim().toLowerCase() },
      ];
    case 'two-factor/verify-totp':
    case 'two-factor/verify-backup-code':
      return [{ rule: rateLimits.secondFactorPerIp, value: ip }];
    case 'two-factor/enable':
      return [{ rule: rateLimits.enrollPerIp, value: ip }];
    case 'sign-out':
      return [];
  }
}

/** Cookie header without the given cookies (matched by name suffix, any prefix). */
function filterCookies(header: string | null, dropSuffixes: readonly string[]): string | null {
  if (!header) return null;
  const kept = header
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const name = part.split('=', 1)[0] ?? '';
      return part !== '' && !dropSuffixes.some((suffix) => name.endsWith(suffix));
    });
  return kept.length > 0 ? kept.join('; ') : null;
}

// Trusted-device cookies are never forwarded: a second factor is required at every sign-in.
const ALWAYS_DROPPED_COOKIES = ['.trust_device'];
// For a pending sign-in challenge, the session cookie must not reach Better Auth.
const SESSION_COOKIES = ['.session_token', '.session_data'];

/**
 * Whether the endpoint may be used in this state, and which branch of Better Auth it targets.
 * `withSession: false` strips the session cookie so Better Auth uses the pending challenge.
 */
function routeForState(
  name: EndpointName,
  state: AuthStateKind,
): { allowed: false } | { allowed: true; withSession: boolean } {
  switch (name) {
    case 'sign-in/email':
      return { allowed: true, withSession: false };
    case 'sign-out':
      return { allowed: true, withSession: true };
    case 'two-factor/enable':
      return state === 'enrollment_required'
        ? { allowed: true, withSession: true }
        : { allowed: false };
    case 'two-factor/verify-totp':
      if (state === 'enrollment_required') return { allowed: true, withSession: true };
      return state === 'anonymous' ? { allowed: true, withSession: false } : { allowed: false };
    case 'two-factor/verify-backup-code':
      return state === 'anonymous' ? { allowed: true, withSession: false } : { allowed: false };
  }
}

/** Body sent to Better Auth: our validated fields plus fixed server-side options. */
function forwardedBody(name: EndpointName, body: Record<string, string>): Record<string, unknown> {
  switch (name) {
    case 'sign-in/email':
      return { email: body.email, password: body.password, rememberMe: true };
    case 'two-factor/enable':
      return { password: body.password, method: 'totp' };
    case 'two-factor/verify-totp':
    case 'two-factor/verify-backup-code':
      return { code: body.code, trustDevice: false };
    case 'sign-out':
      return {};
  }
}

function buildForwardRequest(
  name: EndpointName,
  request: Request,
  origin: string,
  body: Record<string, unknown>,
  withSession: boolean,
): Request {
  const headers = new Headers({ 'content-type': 'application/json', origin });
  const cookie = filterCookies(request.headers.get('cookie'), [
    ...ALWAYS_DROPPED_COOKIES,
    ...(withSession ? [] : SESSION_COOKIES),
  ]);
  if (cookie) headers.set('cookie', cookie);
  for (const name of ['cf-connecting-ip', 'user-agent']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Request(`${origin}${AUTH_BASE_PATH}/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await response.json();
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Maps a Better Auth error to our stable error code. */
function mapError(
  name: EndpointName,
  status: number,
  betterAuthCode: unknown,
): { status: number; error: AuthErrorCode } {
  switch (betterAuthCode) {
    case 'INVALID_EMAIL_OR_PASSWORD':
      return { status: 401, error: 'invalid_credentials' };
    case 'INVALID_PASSWORD':
      return { status: 400, error: 'invalid_password' };
    case 'INVALID_CODE':
    case 'INVALID_BACKUP_CODE':
      return { status: 401, error: 'invalid_code' };
    case 'INVALID_TWO_FACTOR_COOKIE':
    case 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE':
      return { status: 401, error: 'challenge_expired' };
    case 'ACCOUNT_TEMPORARILY_LOCKED':
      return { status: 429, error: 'locked' };
  }
  if (status === 401) {
    return {
      status: 401,
      error: name === 'sign-in/email' ? 'invalid_credentials' : 'session_expired',
    };
  }
  if (status === 403) return { status: 403, error: 'forbidden' };
  if (status === 429) return { status: 429, error: 'rate_limited' };
  if (status >= 500) return { status: 500, error: 'server_error' };
  return { status: 400, error: 'invalid_request' };
}

/** Success body for the browser (never a token or a user record). */
function successBody(
  name: EndpointName,
  data: Record<string, unknown> | null,
): Record<string, unknown> | null {
  switch (name) {
    case 'sign-in/email': {
      // Enrolled users get a pending challenge; others a password-only session for enrollment.
      const next: AdminPath =
        data?.twoFactorRedirect === true ? adminPaths.challenge : adminPaths.setup;
      return { next };
    }
    case 'two-factor/enable':
      return isEnrollmentResponse(data)
        ? { totpURI: data.totpURI, backupCodes: data.backupCodes }
        : null;
    case 'two-factor/verify-totp':
    case 'two-factor/verify-backup-code':
      return { next: adminPaths.home };
    case 'sign-out':
      return { next: adminPaths.signIn };
  }
}

/** After enrollment: drop the user's remaining password-only sessions and record the event. */
async function completeEnrollment(db: D1Database, userId: string): Promise<void> {
  await db.batch([
    db
      .prepare("DELETE FROM auth_sessions WHERE user_id = ? AND assurance = 'password'")
      .bind(userId),
    db
      .prepare(
        `INSERT INTO audit_events (id, actor_id, action, entity_type, entity_id)
         VALUES (?, ?, 'auth.two_factor_enroll', 'user', ?)`,
      )
      .bind(crypto.randomUUID(), userId, userId),
  ]);
}

/** Handles every request to `/api/auth/*`. */
export async function handleAuthRequest(request: Request, env: unknown): Promise<Response> {
  try {
    const name = matchEndpoint(request.url);
    if (!name) return errorResponse(404, 'not_found');
    if (request.method !== 'POST') {
      return errorResponse(405, 'method_not_allowed', { headers: { allow: 'POST' } });
    }

    const { auth, config, db } = getAuthContext(env);
    if (!isSameOriginRequest(request, config.origin)) return errorResponse(403, 'forbidden');

    const parsed = await readBody(request, endpoints[name]);
    if (!parsed.ok) return errorResponse(parsed.status, parsed.error);

    const limit = await hitAll(db, config.secret, rateLimitChecks(name, request, parsed.body));
    if (limit.limited) {
      return errorResponse(429, 'rate_limited', {
        headers: { 'retry-after': String(limit.retryAfterSeconds) },
      });
    }

    const state = name === 'sign-in/email' ? null : await getAuthState(auth, request.headers);
    const route = routeForState(name, state?.kind ?? 'anonymous');
    if (!route.allowed) return errorResponse(403, 'forbidden');

    const response = await auth.handler(
      buildForwardRequest(
        name,
        request,
        config.origin,
        forwardedBody(name, parsed.body),
        route.withSession,
      ),
    );
    const data = await readJson(response);
    const setCookies = response.headers.getSetCookie();

    // Signing out always ends on the sign-in page; Better Auth deletes the session (if any) and
    // expires the cookies.
    if (name === 'sign-out') {
      const headers = new Headers();
      for (const cookie of setCookies) headers.append('set-cookie', cookie);
      return jsonResponse(200, { next: adminPaths.signIn }, { headers });
    }

    if (!response.ok) {
      const mapped = mapError(name, response.status, data?.code);
      return errorResponse(mapped.status, mapped.error);
    }
    const body = successBody(name, data);
    if (!body) return errorResponse(500, 'server_error');

    if (name === 'two-factor/verify-totp' && state?.kind === 'enrollment_required') {
      await completeEnrollment(db, state.user.id);
    }

    const headers = new Headers();
    for (const cookie of setCookies) headers.append('set-cookie', cookie);
    return jsonResponse(200, body, { headers });
  } catch (error) {
    if (error instanceof AuthConfigurationError || error instanceof DatabaseUnavailableError) {
      console.error(`[auth] unavailable: ${error.message}`);
      return errorResponse(503, 'unavailable');
    }
    console.error(
      `[auth] request failed: ${error instanceof Error ? error.name : 'unknown error'}`,
    );
    return errorResponse(500, 'server_error');
  }
}
