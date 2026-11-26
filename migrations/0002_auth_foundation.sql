-- Migration 0002 — authentication foundation (ORPA-003). Reference: docs/DATABASE.md
--
-- Tables for Better Auth 1.7.26 (pinned exactly in package.json) with the two-factor plugin.
-- Better Auth's logical models and fields are mapped to these snake_case names in
-- src/server/auth/schema.ts; tests/db/auth-schema.test.ts checks that Better Auth's own
-- migration planner finds nothing to create or add (schema drift test).
--
-- Conventions (same as 0001, see its header): STRICT tables, TEXT UUID primary keys, UTC
-- ISO-8601 TEXT timestamps (Better Auth writes Date#toISOString() for SQLite), 0/1 integers for
-- booleans, ON DELETE RESTRICT. Users are never hard-deleted; the actor columns of 0001
-- (archived_by, created_by, uploaded_by, updated_by, actor_id) stay plain TEXT holding users.id,
-- so the audit trail survives any future account change.
--
-- Accounts are created only by the local CLI (scripts/auth-accounts-local.mjs); public sign-up
-- is disabled. No credentials, sessions, or secrets are ever seeded or committed.

-- An administrative user. `role` is server-owned (never accepted from the browser).
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- Stored lower-cased (Better Auth lower-cases emails on sign-in).
  email TEXT NOT NULL UNIQUE
    CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 320 AND instr(email, '@') > 1),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  image TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor')),
  -- Set to 1 by Better Auth only after a TOTP code verifies the enrollment.
  two_factor_enabled INTEGER NOT NULL DEFAULT 0 CHECK (two_factor_enabled IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- A sign-in session. The token is only ever sent to the browser in an HttpOnly cookie.
CREATE TABLE auth_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  token TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  expires_at TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  -- How the session was established. Only sessions created by a successful second-factor
  -- verification are 'two_factor'; everything else (a password-only sign-in before TOTP
  -- enrollment) is 'password' and grants no admin access. Set by a Better Auth database hook
  -- (src/server/auth/auth.ts), never by request input.
  assurance TEXT NOT NULL DEFAULT 'password' CHECK (assurance IN ('password', 'two_factor')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id);

-- A sign-in method of a user. Only the 'credential' provider (email + password) is configured;
-- the OAuth columns exist because Better Auth's schema defines them (always NULL here).
CREATE TABLE auth_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at TEXT,
  refresh_token_expires_at TEXT,
  scope TEXT,
  -- Better Auth scrypt hash ("<salt>:<key>"); never a plain password.
  password TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (provider_id, account_id)
) STRICT;

CREATE INDEX auth_accounts_user_idx ON auth_accounts (user_id);

-- Short-lived values: pending two-factor challenges and their attempt counters.
CREATE TABLE auth_verifications (
  id TEXT PRIMARY KEY NOT NULL,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX auth_verifications_identifier_idx ON auth_verifications (identifier);

-- TOTP enrollment of a user (at most one). `secret` and `backup_codes` are encrypted by Better
-- Auth with BETTER_AUTH_SECRET; `verified` stays 0 until the first TOTP code is confirmed.
CREATE TABLE auth_two_factors (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE RESTRICT,
  secret TEXT NOT NULL,
  backup_codes TEXT NOT NULL,
  -- Better Auth always writes this explicitly; the default fails closed.
  verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
  failed_verification_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_verification_count >= 0),
  locked_until TEXT
) STRICT;

-- Fixed-window rate-limit counters (src/server/auth/limiter.ts). `key` is an HMAC-SHA-256 of
-- "<scope>:<value>" keyed with a secret-derived key, so no email address or IP address is stored.
-- Window starts are epoch milliseconds (integer arithmetic in a single atomic UPSERT).
CREATE TABLE auth_rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  window_start_ms INTEGER NOT NULL CHECK (window_start_ms >= 0),
  count INTEGER NOT NULL CHECK (count >= 1)
) STRICT;
