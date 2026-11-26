/**
 * Local account provisioning: create accounts, set passwords, reset two-factor enrollment.
 * Server-only; used by scripts/auth-accounts-local.mjs and by tests. There is deliberately no
 * HTTP endpoint for any of this.
 *
 * Node loads this file directly with TypeScript type stripping, so it must stay self-contained:
 * runtime imports only `better-auth/crypto` and `./roles.ts` (explicit extension), no `@/`
 * aliases, and only erasable TypeScript syntax (no enums, namespaces, or parameter properties).
 * ESLint enforces the import rules; the CLI smoke test in tests/db enforces the rest.
 *
 * Every change is one `db.batch()` — D1 runs a batch as a single atomic transaction — and is
 * recorded in `audit_events`. All values are bound to `?` placeholders.
 */
import { hashPassword } from 'better-auth/crypto';

import { isRole, type Role } from './roles.ts';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
const NAME_MAX_LENGTH = 200;

export type ProvisioningErrorCode =
  | 'invalid_email'
  | 'invalid_name'
  | 'invalid_role'
  | 'invalid_password'
  | 'account_exists'
  | 'account_not_found'
  | 'schema_missing';

/** A provisioning request was rejected. Messages never contain passwords. */
export class ProvisioningError extends Error {
  readonly code: ProvisioningErrorCode;

  constructor(code: ProvisioningErrorCode, message: string) {
    super(message);
    this.name = 'ProvisioningError';
    this.code = code;
  }
}

/** Trims and lower-cases an email address (Better Auth lower-cases emails on sign-in). */
export function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (
    normalized.length < 3 ||
    normalized.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
  ) {
    throw new ProvisioningError('invalid_email', 'Enter a valid email address.');
  }
  return normalized;
}

function checkPassword(password: string): void {
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw new ProvisioningError(
      'invalid_password',
      `Passwords must be ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters long.`,
    );
  }
}

function checkName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > NAME_MAX_LENGTH) {
    throw new ProvisioningError('invalid_name', `Names must be 1–${NAME_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

/** Fails with a clear message when migration 0002 has not been applied to this database. */
export async function assertAuthSchema(db: D1Database): Promise<void> {
  const table = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .bind('users')
    .first<{ name: string }>();
  if (!table) {
    throw new ProvisioningError(
      'schema_missing',
      'The auth tables do not exist. Run `npm run db:migrate:local` first.',
    );
  }
}

async function findUserId(db: D1Database, email: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string }>();
  return row?.id ?? null;
}

async function requireUserId(db: D1Database, email: string): Promise<string> {
  const id = await findUserId(db, normalizeEmail(email));
  if (!id) throw new ProvisioningError('account_not_found', 'No account has this email address.');
  return id;
}

function auditStatement(db: D1Database, action: string, userId: string, metadata: object) {
  return db
    .prepare(
      `INSERT INTO audit_events (id, actor_id, action, entity_type, entity_id, metadata_json)
       VALUES (?, NULL, ?, 'user', ?, ?)`,
    )
    .bind(crypto.randomUUID(), action, userId, JSON.stringify(metadata));
}

export interface CreateAccountInput {
  email: string;
  name: string;
  role: Role;
  password: string;
}

/**
 * Creates a user with an email + password (credential) account. The user must enroll TOTP at
 * the first sign-in before getting any admin access.
 */
export async function createAccount(
  db: D1Database,
  input: CreateAccountInput,
): Promise<{ userId: string }> {
  const email = normalizeEmail(input.email);
  const name = checkName(input.name);
  if (!isRole(input.role)) {
    throw new ProvisioningError('invalid_role', 'The role must be "admin" or "editor".');
  }
  checkPassword(input.password);
  await assertAuthSchema(db);
  if (await findUserId(db, email)) {
    throw new ProvisioningError('account_exists', 'An account with this email already exists.');
  }

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(input.password);

  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, name, email, email_verified, role, two_factor_enabled,
                            created_at, updated_at)
         VALUES (?, ?, ?, 0, ?, 0, ?, ?)`,
      )
      .bind(userId, name, email, input.role, now, now),
    // Better Auth's credential account: provider 'credential', account_id = user id.
    db
      .prepare(
        `INSERT INTO auth_accounts (id, account_id, provider_id, user_id, password,
                                    created_at, updated_at)
         VALUES (?, ?, 'credential', ?, ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), userId, userId, passwordHash, now, now),
    auditStatement(db, 'user.create', userId, { source: 'local-cli', role: input.role }),
  ]);
  return { userId };
}

/** Replaces the password and signs the user out everywhere. */
export async function setPassword(
  db: D1Database,
  emailInput: string,
  password: string,
): Promise<{ userId: string }> {
  checkPassword(password);
  await assertAuthSchema(db);
  const userId = await requireUserId(db, emailInput);
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(password);

  await db.batch([
    db
      .prepare(
        `UPDATE auth_accounts SET password = ?, updated_at = ?
         WHERE user_id = ? AND provider_id = 'credential'`,
      )
      .bind(passwordHash, now, userId),
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(userId),
    auditStatement(db, 'user.password_set', userId, { source: 'local-cli' }),
  ]);
  return { userId };
}

/**
 * Removes the TOTP enrollment (secret and recovery codes) and signs the user out everywhere.
 * The next sign-in requires a new enrollment. Recovery path for a lost authenticator with no
 * recovery codes left, or after BETTER_AUTH_SECRET was rotated.
 */
export async function resetTwoFactor(
  db: D1Database,
  emailInput: string,
): Promise<{ userId: string }> {
  await assertAuthSchema(db);
  const userId = await requireUserId(db, emailInput);
  const now = new Date().toISOString();

  await db.batch([
    db.prepare('DELETE FROM auth_two_factors WHERE user_id = ?').bind(userId),
    db
      .prepare('UPDATE users SET two_factor_enabled = 0, updated_at = ? WHERE id = ?')
      .bind(now, userId),
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(userId),
    db
      .prepare("DELETE FROM auth_verifications WHERE value = ? AND identifier LIKE '2fa-%'")
      .bind(userId),
    auditStatement(db, 'user.two_factor_reset', userId, { source: 'local-cli' }),
  ]);
  return { userId };
}
