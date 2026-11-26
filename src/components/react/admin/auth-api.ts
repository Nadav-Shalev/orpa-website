/**
 * Typed client for the authentication endpoints (contract: src/lib/admin-auth.ts). Every
 * response is validated at runtime; anything unexpected is an error, never a success.
 * Cookies are HttpOnly and handled by the browser — this module never sees a session token.
 */
import {
  authEndpoints,
  isEnrollmentResponse,
  isErrorResponse,
  isNextStepResponse,
  type AuthErrorCode,
  type EnrollmentResponse,
  type NextStepResponse,
} from '@/lib/admin-auth';

export type ClientErrorCode = AuthErrorCode | 'network_error';

export type AuthResult<T> = { ok: true; data: T } | { ok: false; error: ClientErrorCode };

function errorForStatus(status: number): ClientErrorCode {
  if (status === 401) return 'session_expired';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate_limited';
  if (status === 503) return 'unavailable';
  return status >= 500 ? 'server_error' : 'invalid_request';
}

async function post<T>(
  url: string,
  body: Record<string, string>,
  signal: AbortSignal,
  isExpected: (value: unknown) => value is T,
): Promise<AuthResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  } catch {
    return { ok: false, error: 'network_error' };
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Not JSON: handled below.
  }
  if (response.ok && isExpected(data)) return { ok: true, data };
  if (!response.ok && isErrorResponse(data)) return { ok: false, error: data.error };
  return { ok: false, error: response.ok ? 'server_error' : errorForStatus(response.status) };
}

export function signIn(
  email: string,
  password: string,
  signal: AbortSignal,
): Promise<AuthResult<NextStepResponse>> {
  return post(authEndpoints.signIn, { email, password }, signal, isNextStepResponse);
}

export function enableTwoFactor(
  password: string,
  signal: AbortSignal,
): Promise<AuthResult<EnrollmentResponse>> {
  return post(authEndpoints.enableTwoFactor, { password }, signal, isEnrollmentResponse);
}

export function verifyTotp(
  code: string,
  signal: AbortSignal,
): Promise<AuthResult<NextStepResponse>> {
  return post(authEndpoints.verifyTotp, { code }, signal, isNextStepResponse);
}

export function verifyBackupCode(
  code: string,
  signal: AbortSignal,
): Promise<AuthResult<NextStepResponse>> {
  return post(authEndpoints.verifyBackupCode, { code }, signal, isNextStepResponse);
}

export function signOut(signal: AbortSignal): Promise<AuthResult<NextStepResponse>> {
  return post(authEndpoints.signOut, {}, signal, isNextStepResponse);
}
