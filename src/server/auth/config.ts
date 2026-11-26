/**
 * Authentication configuration read from the Worker environment. Server-only.
 *
 * Local values live in `.dev.vars` (git-ignored; see `.dev.vars.example`); deployed values will
 * be Cloudflare secrets (ORPA-008). Both names are declared in wrangler.jsonc `secrets.required`.
 * A missing or invalid value makes authentication fail closed (HTTP 503) — values are never
 * logged or echoed.
 */

export const AUTH_SECRET_NAME = 'BETTER_AUTH_SECRET';
export const AUTH_URL_NAME = 'BETTER_AUTH_URL';

/** Minimum secret length. Generate one with `node -e "…randomBytes(32).toString('base64url')"`. */
export const MIN_SECRET_LENGTH = 32;

export interface AuthConfig {
  /** Signs cookies and encrypts TOTP secrets and recovery codes. */
  secret: string;
  /** Public origin of the site, e.g. `https://orpadolev.com` or `http://localhost:4321`. */
  origin: string;
  /** Cookies get the `Secure` attribute (and the `__Secure-` prefix) on https origins. */
  secureCookies: boolean;
}

/** The configuration is missing or invalid. The message names the variable, never its value. */
export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthConfigurationError';
  }
}

function readString(env: unknown, name: string): string | undefined {
  if (typeof env !== 'object' || env === null) return undefined;
  const value = (env as Record<string, unknown>)[name];
  return typeof value === 'string' ? value.trim() : undefined;
}

/** Parses an http(s) origin with no path, query, fragment, or credentials. */
function parseOrigin(value: string | undefined): URL | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const isBare =
      (url.pathname === '/' || url.pathname === '') &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      !value.endsWith('/');
    return (url.protocol === 'https:' || url.protocol === 'http:') && isBare ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Reads and validates the authentication configuration from a Worker `env` object. */
export function readAuthConfig(env: unknown): AuthConfig {
  const secret = readString(env, AUTH_SECRET_NAME);
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new AuthConfigurationError(
      `${AUTH_SECRET_NAME} is missing or shorter than ${MIN_SECRET_LENGTH} characters`,
    );
  }
  const url = parseOrigin(readString(env, AUTH_URL_NAME));
  if (!url) {
    throw new AuthConfigurationError(
      `${AUTH_URL_NAME} must be an http(s) origin without a path, e.g. http://localhost:4321`,
    );
  }
  return { secret, origin: url.origin, secureCookies: url.protocol === 'https:' };
}
