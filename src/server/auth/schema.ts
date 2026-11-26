/**
 * Mapping between Better Auth's logical models/fields (camelCase) and the snake_case tables of
 * migrations/0002_auth_foundation.sql, plus the value lists and raw row shapes used by our own
 * queries. Server-only.
 *
 * Keep in sync with the migration, docs/DATABASE.md, and the SQL CHECK value lists.
 * tests/db/auth-schema.test.ts runs Better Auth's own migration planner against a migrated
 * database and fails if any table or column it expects is missing (schema drift).
 */
import type { Role } from './roles';

export const authTables = {
  user: 'users',
  session: 'auth_sessions',
  account: 'auth_accounts',
  verification: 'auth_verifications',
  twoFactor: 'auth_two_factors',
  rateLimit: 'auth_rate_limits',
} as const;

/** Better Auth `modelName` + `fields` options for the core models. */
export const authModelMapping = {
  user: {
    modelName: authTables.user,
    fields: { emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
  },
  session: {
    modelName: authTables.session,
    fields: {
      expiresAt: 'expires_at',
      ipAddress: 'ip_address',
      userAgent: 'user_agent',
      userId: 'user_id',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  account: {
    modelName: authTables.account,
    fields: {
      accountId: 'account_id',
      providerId: 'provider_id',
      userId: 'user_id',
      accessToken: 'access_token',
      refreshToken: 'refresh_token',
      idToken: 'id_token',
      accessTokenExpiresAt: 'access_token_expires_at',
      refreshTokenExpiresAt: 'refresh_token_expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  verification: {
    modelName: authTables.verification,
    fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
  },
} as const;

/** Two-factor plugin `schema` option (its user field and its own table). */
export const twoFactorSchemaMapping = {
  user: { fields: { twoFactorEnabled: 'two_factor_enabled' } },
  twoFactor: {
    modelName: authTables.twoFactor,
    fields: {
      backupCodes: 'backup_codes',
      userId: 'user_id',
      failedVerificationCount: 'failed_verification_count',
      lockedUntil: 'locked_until',
    },
  },
} as const;

/** Must match the `auth_sessions.assurance` CHECK (tested). */
export const sessionAssurances = ['password', 'two_factor'] as const;
export type SessionAssurance = (typeof sessionAssurances)[number];

/** Provider ID of email + password accounts (Better Auth's credential provider). */
export const CREDENTIAL_PROVIDER_ID = 'credential';

// Raw rows as D1 returns them (only the columns our own queries read).

export interface UserRow {
  id: string;
  name: string;
  email: string;
  email_verified: number;
  role: Role;
  two_factor_enabled: number;
  created_at: string;
  updated_at: string;
}

export interface AuthSessionRow {
  id: string;
  user_id: string;
  expires_at: string;
  assurance: SessionAssurance;
  created_at: string;
}
