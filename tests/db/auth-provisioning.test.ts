import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getPlatformProxy } from 'wrangler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createAccount,
  ProvisioningError,
  resetTwoFactor,
  setPassword,
} from '@/server/auth/provisioning';
import { queryAll, queryFirst } from '@/server/db/query';

import { authEnv, Browser, enrolledBrowser, provision, type AuthEnv } from './auth-helpers';
import { createTestDatabase, type TestDatabase } from './helpers';

let t: TestDatabase;
let env: AuthEnv;

beforeAll(async () => {
  t = await createTestDatabase();
  env = authEnv(t.db);
});
afterAll(() => t.dispose());

const rejects = (promise: Promise<unknown>, code: string) =>
  expect(promise).rejects.toSatisfy(
    (error) => error instanceof ProvisioningError && error.code === code,
  );

describe('createAccount', () => {
  it('creates a user with a hashed credential password and an audit event', async () => {
    const { userId } = await createAccount(t.db, {
      email: '  New.Admin@Example.test ',
      name: ' New Admin ',
      role: 'admin',
      password: 'correct horse battery staple',
    });
    const user = await queryFirst<Record<string, unknown>>(
      t.db,
      'SELECT name, email, role, two_factor_enabled, email_verified FROM users WHERE id = ?',
      [userId],
    );
    expect(user).toEqual({
      name: 'New Admin',
      email: 'new.admin@example.test',
      role: 'admin',
      two_factor_enabled: 0,
      email_verified: 0,
    });
    const account = await queryFirst<{ provider_id: string; account_id: string; password: string }>(
      t.db,
      'SELECT provider_id, account_id, password FROM auth_accounts WHERE user_id = ?',
      [userId],
    );
    expect(account?.provider_id).toBe('credential');
    expect(account?.account_id).toBe(userId);
    expect(account?.password).not.toContain('correct horse');
    expect(account?.password).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);

    const audit = await queryAll<{ action: string; metadata_json: string }>(
      t.db,
      "SELECT action, metadata_json FROM audit_events WHERE entity_type = 'user' AND entity_id = ?",
      [userId],
    );
    expect(audit).toEqual([
      { action: 'user.create', metadata_json: '{"source":"local-cli","role":"admin"}' },
    ]);

    // The account works with Better Auth and must enroll TOTP first.
    const result = await new Browser(env).signIn(
      'new.admin@example.test',
      'correct horse battery staple',
    );
    expect(result.body).toEqual({ next: '/admin/2fa/setup' });
  });

  it('refuses duplicates, invalid roles, short or long passwords, and bad emails', async () => {
    const base = {
      email: 'dup@example.test',
      name: 'Dup',
      role: 'editor' as const,
      password: 'x'.repeat(12),
    };
    await createAccount(t.db, base);
    await rejects(createAccount(t.db, { ...base, email: 'DUP@example.test' }), 'account_exists');
    await rejects(
      createAccount(t.db, { ...base, email: 'r@example.test', role: 'owner' as 'admin' }),
      'invalid_role',
    );
    await rejects(
      createAccount(t.db, { ...base, email: 's@example.test', password: 'x'.repeat(11) }),
      'invalid_password',
    );
    await rejects(
      createAccount(t.db, { ...base, email: 'l@example.test', password: 'x'.repeat(129) }),
      'invalid_password',
    );
    await rejects(createAccount(t.db, { ...base, email: 'not-an-email' }), 'invalid_email');
    await rejects(
      createAccount(t.db, { ...base, email: 'n@example.test', name: ' ' }),
      'invalid_name',
    );
  });
});

describe('setPassword', () => {
  it('replaces the password and signs the user out everywhere', async () => {
    const account = await provision(t.db);
    const { browser } = await enrolledBrowser(env, account);
    await setPassword(t.db, account.email, 'a-brand-new-password');

    expect(await browser.state()).toEqual({ kind: 'anonymous' });
    expect((await new Browser(env).signIn(account.email, account.password)).status).toBe(401);
    expect((await new Browser(env).signIn(account.email, 'a-brand-new-password')).status).toBe(200);
    await rejects(setPassword(t.db, 'missing@example.test', 'x'.repeat(12)), 'account_not_found');
  });
});

describe('resetTwoFactor (lost authenticator and recovery codes)', () => {
  it('removes the enrollment, signs out everywhere, and requires a new enrollment', async () => {
    const account = await provision(t.db);
    const { browser } = await enrolledBrowser(env, account);
    await resetTwoFactor(t.db, account.email);

    expect(await browser.state()).toEqual({ kind: 'anonymous' });
    const rows = await queryAll(t.db, 'SELECT id FROM auth_two_factors WHERE user_id = ?', [
      account.userId,
    ]);
    expect(rows).toEqual([]);
    expect((await new Browser(env).signIn(account.email, account.password)).body).toEqual({
      next: '/admin/2fa/setup',
    });
    const audit = await queryFirst<{ n: number }>(
      t.db,
      "SELECT count(*) AS n FROM audit_events WHERE action = 'user.two_factor_reset' AND entity_id = ?",
      [account.userId],
    );
    expect(audit?.n).toBe(1);
  });
});

describe('scripts/auth-accounts-local.mjs (real CLI, local database only)', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const cli = join(root, 'scripts', 'auth-accounts-local.mjs');
  const childEnv = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
  let persistDir: string;

  beforeAll(() => {
    persistDir = mkdtempSync(join(tmpdir(), 'orpa-cli-test-'));
    execFileSync(
      process.execPath,
      [wranglerBin, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persistDir],
      { cwd: root, env: childEnv, stdio: 'ignore' },
    );
  });
  afterAll(() =>
    rmSync(persistDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }),
  );

  const runCli = (args: string[], input?: string) =>
    spawnSync(process.execPath, [cli, ...args, '--persist-to', persistDir], {
      cwd: root,
      env: childEnv,
      input,
      encoding: 'utf8',
    });

  it('creates an account from a password on stdin, without printing it', async () => {
    const password = 'cli-password-1234';
    const result = runCli(
      [
        'create',
        '--email',
        'cli@example.test',
        '--name',
        'CLI Admin',
        '--role',
        'admin',
        '--password-stdin',
      ],
      `${password}\n`,
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Created admin account');
    expect(result.stdout + result.stderr).not.toContain(password);

    const proxy = await getPlatformProxy<Env>({
      configPath: join(root, 'wrangler.jsonc'),
      persist: { path: join(persistDir, 'v3') },
      remoteBindings: false,
    });
    try {
      const cliEnv = authEnv(proxy.env.DB);
      const signIn = await new Browser(cliEnv).signIn('cli@example.test', password);
      expect(signIn.body).toEqual({ next: '/admin/2fa/setup' });
    } finally {
      await proxy.dispose();
    }
  });

  it('refuses to read a password from a non-interactive terminal without --password-stdin', () => {
    const result = runCli(
      ['create', '--email', 'x@example.test', '--name', 'X', '--role', 'editor'],
      '',
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--password-stdin');
  });

  it('reports provisioning errors without a stack trace', () => {
    const result = runCli(
      [
        'create',
        '--email',
        'cli@example.test',
        '--name',
        'Again',
        '--role',
        'admin',
        '--password-stdin',
      ],
      'another-password-1\n',
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('already exists');
    expect(result.stderr).not.toMatch(/\n\s+at /);
  });

  it('rejects unknown commands and options', () => {
    expect(runCli(['delete', '--email', 'cli@example.test']).status).toBe(1);
    expect(runCli(['create', '--email', 'a@example.test', '--remote']).status).toBe(1);
  });
});
