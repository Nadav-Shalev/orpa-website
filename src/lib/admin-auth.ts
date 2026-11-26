/**
 * Contract between the browser (admin React islands) and the authentication endpoints
 * (`/api/auth/*`, served by src/server/auth/handler.ts). Shared by both sides, so it must stay
 * free of server-only imports.
 *
 * Responses never contain session tokens or user records: success bodies only say where to go
 * next (or carry the one-time enrollment data); failures carry a stable error code that the UI
 * maps to a translated message.
 */

/** Admin pages (injected routes, see src/integrations/admin-routes.ts). */
export const adminPaths = {
  home: '/admin',
  signIn: '/admin/login',
  challenge: '/admin/2fa',
  setup: '/admin/2fa/setup',
} as const;
export type AdminPath = (typeof adminPaths)[keyof typeof adminPaths];

/** The only authentication endpoints the browser may call (all `POST` + JSON). */
export const authEndpoints = {
  signIn: '/api/auth/sign-in/email',
  signOut: '/api/auth/sign-out',
  enableTwoFactor: '/api/auth/two-factor/enable',
  verifyTotp: '/api/auth/two-factor/verify-totp',
  verifyBackupCode: '/api/auth/two-factor/verify-backup-code',
} as const;

export const authErrorCodes = [
  'invalid_request',
  'not_found',
  'method_not_allowed',
  'payload_too_large',
  'forbidden',
  'invalid_credentials',
  'invalid_password',
  'invalid_code',
  'challenge_expired',
  'session_expired',
  'locked',
  'rate_limited',
  'unavailable',
  'server_error',
] as const;
export type AuthErrorCode = (typeof authErrorCodes)[number];

/** Success: navigate to `next`. */
export interface NextStepResponse {
  next: AdminPath;
}

/** Success of `two-factor/enable`: shown once, never stored by the browser. */
export interface EnrollmentResponse {
  totpURI: string;
  backupCodes: string[];
}

export interface ErrorResponse {
  error: AuthErrorCode;
}

const adminPathValues: readonly string[] = Object.values(adminPaths);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isAdminPath(value: unknown): value is AdminPath {
  return typeof value === 'string' && adminPathValues.includes(value);
}

export function isAuthErrorCode(value: unknown): value is AuthErrorCode {
  return typeof value === 'string' && (authErrorCodes as readonly string[]).includes(value);
}

export function isNextStepResponse(value: unknown): value is NextStepResponse {
  return isRecord(value) && isAdminPath(value.next);
}

export function isEnrollmentResponse(value: unknown): value is EnrollmentResponse {
  return (
    isRecord(value) &&
    typeof value.totpURI === 'string' &&
    value.totpURI.startsWith('otpauth://totp/') &&
    Array.isArray(value.backupCodes) &&
    value.backupCodes.length > 0 &&
    value.backupCodes.every((code) => typeof code === 'string' && code.length > 0)
  );
}

export function isErrorResponse(value: unknown): value is ErrorResponse {
  return isRecord(value) && isAuthErrorCode(value.error);
}
