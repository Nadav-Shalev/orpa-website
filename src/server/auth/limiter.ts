/**
 * Fixed-window rate limiting in D1 for the authentication endpoints. Server-only.
 *
 * Each check is ONE atomic statement (INSERT … ON CONFLICT DO UPDATE … RETURNING), so concurrent
 * requests can never exceed the limit. Keys are HMAC-SHA-256 values keyed with a key derived from
 * BETTER_AUTH_SECRET, so the table holds no email address, no IP address, and no unkeyed hash
 * that could be reversed by guessing.
 */
import { queryFirst } from '@/server/db/query';

export interface RateLimitRule {
  /** Bucket name, part of the hashed key (e.g. `sign-in:ip`). */
  scope: string;
  windowSeconds: number;
  max: number;
}

export interface RateLimitResult {
  limited: boolean;
  /** Seconds until the current window ends (for `Retry-After`). */
  retryAfterSeconds: number;
}

const encoder = new TextEncoder();
const KEY_DERIVATION_LABEL = 'orpa-dolev:auth-rate-limit:v1';
const derivedKeys = new Map<string, Promise<CryptoKey>>();

/** HMAC key derived from the auth secret with a fixed label (domain separation). */
function rateLimitKey(secret: string): Promise<CryptoKey> {
  let key = derivedKeys.get(secret);
  if (!key) {
    key = (async () => {
      const master = await crypto.subtle.importKey(
        'raw',
        encoder.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const derived = await crypto.subtle.sign(
        'HMAC',
        master,
        encoder.encode(KEY_DERIVATION_LABEL),
      );
      return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, [
        'sign',
      ]);
    })();
    derivedKeys.set(secret, key);
  }
  return key;
}

/** Hex HMAC-SHA-256 of `<scope>:<value>`. Exported for tests. */
export async function rateLimitBucketKey(
  secret: string,
  scope: string,
  value: string,
): Promise<string> {
  const signature = await crypto.subtle.sign(
    'HMAC',
    await rateLimitKey(secret),
    encoder.encode(`${scope}:${value}`),
  );
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

/**
 * Counts one request in the bucket and reports whether it is over the limit. A window that has
 * ended restarts at 1 inside the same statement.
 */
export async function hit(
  db: D1Database,
  secret: string,
  rule: RateLimitRule,
  value: string,
  now = Date.now(),
): Promise<RateLimitResult> {
  const key = await rateLimitBucketKey(secret, rule.scope, value);
  const windowMs = rule.windowSeconds * 1000;
  const row = await queryFirst<{ count: number; window_start_ms: number }>(
    db,
    `INSERT INTO auth_rate_limits (key, window_start_ms, count) VALUES (?1, ?2, 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN auth_rate_limits.window_start_ms <= ?2 - ?3 THEN 1
                    ELSE auth_rate_limits.count + 1 END,
       window_start_ms = CASE WHEN auth_rate_limits.window_start_ms <= ?2 - ?3 THEN ?2
                              ELSE auth_rate_limits.window_start_ms END
     RETURNING count, window_start_ms`,
    [key, now, windowMs],
  );
  if (!row) throw new Error('Rate limit update returned no row');
  const retryAfterSeconds = Math.max(1, Math.ceil((row.window_start_ms + windowMs - now) / 1000));
  return { limited: row.count > rule.max, retryAfterSeconds };
}

/** Counts the request in every bucket; limited if any bucket is over its limit. */
export async function hitAll(
  db: D1Database,
  secret: string,
  checks: readonly { rule: RateLimitRule; value: string }[],
  now = Date.now(),
): Promise<RateLimitResult> {
  let result: RateLimitResult = { limited: false, retryAfterSeconds: 0 };
  for (const { rule, value } of checks) {
    const current = await hit(db, secret, rule, value, now);
    if (current.limited) {
      result = {
        limited: true,
        retryAfterSeconds: Math.max(result.retryAfterSeconds, current.retryAfterSeconds),
      };
    }
  }
  return result;
}
