/**
 * Resolves who is making a request, from the session cookie and the database. Server-only.
 *
 * The role and the two-factor status always come from D1 through the session — never from the
 * request. Admin access requires a session created by a successful second factor
 * (`assurance = 'two_factor'`) for a user whose enrollment is complete.
 */
import { getDatabase } from '@/server/db/client';

import { getAuth, type Auth } from './auth';
import { readAuthConfig, type AuthConfig } from './config';
import { isRole, permissionsOf, type Permission, type Role } from './roles';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
}

export type AuthState =
  /** No valid session (or a password-only session left over after enrollment completed). */
  | { kind: 'anonymous' }
  /** Password verified, TOTP enrollment not completed: may only enroll. */
  | { kind: 'enrollment_required'; user: AuthUser }
  /** Signed in, but the stored role is not a known role: denied everything. */
  | { kind: 'forbidden'; user: AuthUser }
  /** Password + second factor verified, valid role. */
  | {
      kind: 'authenticated';
      user: AuthUser & { role: Role };
      permissions: readonly Permission[];
    };

export type AuthStateKind = AuthState['kind'];

/** The auth instance and configuration for a Worker `env` (throws when misconfigured). */
export function getAuthContext(env: unknown): { auth: Auth; config: AuthConfig; db: D1Database } {
  const config = readAuthConfig(env);
  const db = getDatabase(env);
  return { auth: getAuth(db, config), config, db };
}

/** Classifies the session carried by `headers`. */
export async function getAuthState(auth: Auth, headers: Headers): Promise<AuthState> {
  const result = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
  if (!result) return { kind: 'anonymous' };

  const { session, user } = result;
  const base: AuthUser = { id: user.id, name: user.name, email: user.email };
  const enrolled = user.twoFactorEnabled === true;

  if (session.assurance === 'two_factor' && enrolled) {
    if (!isRole(user.role)) return { kind: 'forbidden', user: base };
    return {
      kind: 'authenticated',
      user: { ...base, role: user.role },
      permissions: permissionsOf(user.role),
    };
  }
  if (session.assurance === 'password' && !enrolled) {
    if (!isRole(user.role)) return { kind: 'forbidden', user: base };
    return { kind: 'enrollment_required', user: base };
  }
  // A password-only session of a user who has since completed enrollment (for example on
  // another device) grants nothing.
  return { kind: 'anonymous' };
}

export async function resolveAuthState(request: Request, env: unknown): Promise<AuthState> {
  const { auth } = getAuthContext(env);
  return getAuthState(auth, request.headers);
}
