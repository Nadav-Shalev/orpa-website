import { getMigrations } from 'better-auth/db/migration';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { buildAuthOptions } from '@/server/auth/auth';
import { roles } from '@/server/auth/roles';
import { authTables, sessionAssurances } from '@/server/auth/schema';
import { queryAll } from '@/server/db/query';

import { CHECK, createTestDatabase, exec, FOREIGN_KEY, UNIQUE, type TestDatabase } from './helpers';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.dispose());

const config = { secret: 's'.repeat(40), origin: 'http://localhost:4321', secureCookies: false };

function insertUser(db: D1Database, id: string, email: string, role = 'admin') {
  return exec(
    db,
    'INSERT INTO users (id, name, email, role) VALUES (?, ?, ?, ?)',
    id,
    'Name',
    email,
    role,
  );
}

describe('migration 0002 — auth tables', () => {
  it('creates every auth table as a STRICT table', async () => {
    const rows = await queryAll<{ name: string; sql: string }>(
      t.db,
      `SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name IN (${Object.values(
        authTables,
      )
        .map(() => '?')
        .join(', ')})`,
      Object.values(authTables),
    );
    expect(rows.map((row) => row.name).sort()).toEqual(Object.values(authTables).sort());
    for (const row of rows) expect(row.sql).toMatch(/\)\s*STRICT$/);
  });

  it('matches what Better Auth expects (no table or column missing)', async () => {
    // Better Auth's own planner logs type notes (STRICT tables store dates as TEXT); silence them.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { toBeCreated, toBeAdded } = await getMigrations(buildAuthOptions(t.db, config));
      expect(toBeCreated).toEqual([]);
      expect(toBeAdded).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it('accepts exactly the roles defined in src/server/auth/roles.ts', async () => {
    for (const role of roles) await insertUser(t.db, `role-${role}`, `${role}@example.test`, role);
    for (const role of ['owner', 'Admin', ''] as const) {
      await expect(
        insertUser(t.db, `bad-${role}`, `bad-${role}@example.test`, role),
      ).rejects.toThrow(CHECK);
    }
  });

  it('accepts exactly the session assurance levels of src/server/auth/schema.ts', async () => {
    await insertUser(t.db, 'session-user', 'session-user@example.test');
    const insert = (id: string, assurance: string) =>
      exec(
        t.db,
        `INSERT INTO auth_sessions (id, token, user_id, expires_at, assurance)
         VALUES (?, ?, 'session-user', '2030-01-01T00:00:00.000Z', ?)`,
        id,
        `token-${id}`,
        assurance,
      );
    for (const assurance of sessionAssurances) await insert(`s-${assurance}`, assurance);
    await expect(insert('s-bad', 'totp')).rejects.toThrow(CHECK);
    // The default is the low-assurance level (fail closed).
    await exec(
      t.db,
      `INSERT INTO auth_sessions (id, token, user_id, expires_at)
       VALUES ('s-default', 'token-default', 'session-user', '2030-01-01T00:00:00.000Z')`,
    );
    const row = await t.db
      .prepare("SELECT assurance FROM auth_sessions WHERE id = 's-default'")
      .first<{ assurance: string }>();
    expect(row?.assurance).toBe('password');
  });

  it('stores emails lower-cased and unique', async () => {
    await expect(insertUser(t.db, 'upper', 'Upper@Example.test')).rejects.toThrow(CHECK);
    await insertUser(t.db, 'unique-1', 'unique@example.test');
    await expect(insertUser(t.db, 'unique-2', 'unique@example.test')).rejects.toThrow(UNIQUE);
  });

  it('defaults two-factor enrollment to "not verified" (fail closed)', async () => {
    await insertUser(t.db, 'tf-user', 'tf-user@example.test');
    await exec(
      t.db,
      "INSERT INTO auth_two_factors (id, user_id, secret, backup_codes) VALUES ('tf', 'tf-user', 'x', 'y')",
    );
    const row = await t.db
      .prepare("SELECT verified FROM auth_two_factors WHERE id = 'tf'")
      .first<{ verified: number }>();
    expect(row?.verified).toBe(0);
  });

  it('never deletes auth data implicitly (ON DELETE RESTRICT)', async () => {
    await insertUser(t.db, 'restrict-user', 'restrict@example.test');
    await exec(
      t.db,
      `INSERT INTO auth_sessions (id, token, user_id, expires_at)
       VALUES ('restrict-session', 'restrict-token', 'restrict-user', '2030-01-01T00:00:00.000Z')`,
    );
    await expect(exec(t.db, "DELETE FROM users WHERE id = 'restrict-user'")).rejects.toThrow(
      FOREIGN_KEY,
    );
    await expect(
      exec(
        t.db,
        `INSERT INTO auth_sessions (id, token, user_id, expires_at)
         VALUES ('orphan', 'orphan-token', 'missing-user', '2030-01-01T00:00:00.000Z')`,
      ),
    ).rejects.toThrow(FOREIGN_KEY);
  });

  it('keeps the 0001 actor columns as plain references (audit survives account changes)', async () => {
    for (const table of ['documents', 'content_revisions', 'media_assets', 'audit_events']) {
      const keys = await queryAll<{ table: string }>(t.db, `PRAGMA foreign_key_list(${table})`);
      expect(keys.map((key) => key.table)).not.toContain('users');
    }
  });

  it('rate-limit counters must be positive', async () => {
    await expect(
      exec(t.db, "INSERT INTO auth_rate_limits (key, window_start_ms, count) VALUES ('k', 0, 0)"),
    ).rejects.toThrow(CHECK);
  });
});
