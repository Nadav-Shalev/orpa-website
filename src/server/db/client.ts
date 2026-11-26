/**
 * Access to the Cloudflare D1 binding. Server-only: never import from React components or client
 * scripts (enforced by ESLint).
 */

/** Name of the D1 binding in wrangler.jsonc. */
export const DATABASE_BINDING = 'DB';

/** The D1 binding is missing or is not a D1 database (a configuration problem, not a query error). */
export class DatabaseUnavailableError extends Error {
  constructor(binding: string) {
    super(`D1 binding "${binding}" is missing or invalid`);
    this.name = 'DatabaseUnavailableError';
  }
}

export function isD1Database(value: unknown): value is D1Database {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<Record<keyof D1Database, unknown>>;
  return typeof candidate.prepare === 'function' && typeof candidate.batch === 'function';
}

/**
 * Returns the D1 binding from a Worker `env` object. Accepts `unknown` so a missing or
 * misconfigured binding fails here, predictably, instead of deep inside a query.
 */
export function getDatabase(env: unknown, binding: string = DATABASE_BINDING): D1Database {
  const value =
    typeof env === 'object' && env !== null ? (env as Record<string, unknown>)[binding] : undefined;
  if (!isD1Database(value)) throw new DatabaseUnavailableError(binding);
  return value;
}
