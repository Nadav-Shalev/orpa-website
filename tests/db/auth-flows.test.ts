import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PASSWORD_SESSION_MAX_AGE_SECONDS, SESSION_MAX_AGE_SECONDS } from '@/server/auth/auth';
import { getAuthContext } from '@/server/auth/session';
import { queryAll, queryFirst } from '@/server/db/query';

import {
  authEnv,
  Browser,
  codeFor,
  enrolledBrowser,
  provision,
  type AuthEnv,
} from './auth-helpers';
import { createTestDatabase, exec, type TestDatabase } from './helpers';

// Full authentication flows: Better Auth (in Node) against a real local D1 database, through the
// same handler the Worker uses for /api/auth/*.

let t: TestDatabase;
let env: AuthEnv;

beforeAll(async () => {
  t = await createTestDatabase();
  env = authEnv(t.db);
});
afterAll(() => t.dispose());

const sessionsOf = (userId: string) =>
  queryAll<{ assurance: string; expires_at: string; created_at: string }>(
    t.db,
    'SELECT assurance, expires_at, created_at FROM auth_sessions WHERE user_id = ?',
    [userId],
  );

describe('public sign-up', () => {
  it('is not reachable through the API (404)', async () => {
    const response = await new Browser(env).post('sign-up/email', {
      email: 'new@example.test',
      password: 'a-long-password',
      name: 'New',
    });
    expect(response.status).toBe(404);
    const count = await queryFirst<{ n: number }>(t.db, 'SELECT count(*) AS n FROM users');
    expect(count?.n).toBe(0);
  });

  it('is also disabled inside Better Auth itself', async () => {
    const { auth } = getAuthContext(env);
    const response = await auth.handler(
      new Request(`${env.BETTER_AUTH_URL}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: env.BETTER_AUTH_URL },
        body: JSON.stringify({ email: 'x@example.test', password: 'a-long-password', name: 'X' }),
      }),
    );
    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe(
      'EMAIL_PASSWORD_SIGN_UP_DISABLED',
    );
  });
});

describe('password sign-in', () => {
  it('rejects a wrong password and an unknown email identically', async () => {
    const account = await provision(t.db);
    const wrong = await new Browser(env).signIn(account.email, 'not-the-password');
    const unknown = await new Browser(env).signIn('nobody@example.test', 'not-the-password');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual({ error: 'invalid_credentials' });
    expect(unknown.body).toEqual(wrong.body);
    expect(wrong.setCookies).toEqual([]);
  });

  it('accepts the email in any letter case', async () => {
    const account = await provision(t.db);
    const result = await new Browser(env).signIn(account.email.toUpperCase(), account.password);
    expect(result.status).toBe(200);
  });

  it('gives a not-yet-enrolled user only a short password-level session', async () => {
    const account = await provision(t.db);
    const browser = new Browser(env);
    const result = await browser.signIn(account.email, account.password);

    expect(result.status).toBe(200);
    expect(result.body).toEqual({ next: '/admin/2fa/setup' });
    expect(JSON.stringify(result.body)).not.toMatch(/token|user/i);
    expect(await browser.state()).toMatchObject({ kind: 'enrollment_required' });

    const [session] = await sessionsOf(account.userId);
    expect(session?.assurance).toBe('password');
    const lifetime = Date.parse(session!.expires_at) - Date.parse(session!.created_at);
    expect(Math.abs(lifetime - PASSWORD_SESSION_MAX_AGE_SECONDS * 1000)).toBeLessThan(5000);
  });
});

describe('TOTP enrollment', () => {
  it('requires the password, then verification before activation', async () => {
    const account = await provision(t.db);
    const browser = new Browser(env);
    await browser.signIn(account.email, account.password);

    expect((await browser.post('two-factor/enable', { password: 'wrong-password' })).body).toEqual({
      error: 'invalid_password',
    });
    const enable = await browser.post('two-factor/enable', { password: account.password });
    expect(enable.status).toBe(200);
    expect(Object.keys(enable.body!).sort()).toEqual(['backupCodes', 'totpURI']);
    expect(enable.body!.totpURI).toMatch(/^otpauth:\/\/totp\/Orpa%20Dolev:.*issuer=Orpa\+Dolev/);
    expect(enable.body!.backupCodes).toHaveLength(10);

    // Not active yet: still no admin access, and the account is not marked enrolled.
    expect(await browser.state()).toMatchObject({ kind: 'enrollment_required' });
    const user = await queryFirst<{ two_factor_enabled: number }>(
      t.db,
      'SELECT two_factor_enabled FROM users WHERE id = ?',
      [account.userId],
    );
    expect(user?.two_factor_enabled).toBe(0);

    expect((await browser.post('two-factor/verify-totp', { code: '000000' })).body).toEqual({
      error: 'invalid_code',
    });
    expect(await browser.state()).toMatchObject({ kind: 'enrollment_required' });

    const verify = await browser.post('two-factor/verify-totp', {
      code: codeFor(enable.body!.totpURI as string),
    });
    expect(verify.body).toEqual({ next: '/admin' });
    expect(await browser.state()).toMatchObject({
      kind: 'authenticated',
      user: { role: 'admin', email: account.email },
    });

    const sessions = await sessionsOf(account.userId);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.assurance).toBe('two_factor');
    const lifetime = Date.parse(sessions[0]!.expires_at) - Date.parse(sessions[0]!.created_at);
    expect(Math.abs(lifetime - SESSION_MAX_AGE_SECONDS * 1000)).toBeLessThan(5000);

    const audit = await queryFirst<{ actor_id: string }>(
      t.db,
      "SELECT actor_id FROM audit_events WHERE action = 'auth.two_factor_enroll' AND entity_id = ?",
      [account.userId],
    );
    expect(audit?.actor_id).toBe(account.userId);
  });

  it('cannot be restarted once enrollment is complete (no re-keying through the API)', async () => {
    const account = await provision(t.db);
    const { browser } = await enrolledBrowser(env, account);
    const again = await browser.post('two-factor/enable', { password: account.password });
    expect(again.status).toBe(403);
  });

  it('leaves password-only sessions from other devices powerless and deletes them', async () => {
    const account = await provision(t.db);
    const other = new Browser(env);
    await other.signIn(account.email, account.password);
    expect(await other.state()).toMatchObject({ kind: 'enrollment_required' });

    await enrolledBrowser(env, account);

    expect(await other.state()).toEqual({ kind: 'anonymous' });
    const sessions = await sessionsOf(account.userId);
    expect(sessions.map((session) => session.assurance)).toEqual(['two_factor']);
  });

  it('can be restarted securely after an interruption', async () => {
    const account = await provision(t.db);

    // First attempt: the secret and recovery codes are shown, then the tab is closed.
    const first = new Browser(env);
    await first.signIn(account.email, account.password);
    const abandoned = await first.post('two-factor/enable', { password: account.password });
    const abandonedUri = abandoned.body!.totpURI as string;
    const abandonedCodes = abandoned.body!.backupCodes as string[];

    // Meanwhile there is no admin access.
    expect(await first.state()).toMatchObject({ kind: 'enrollment_required' });

    // Later: sign in again (new browser) and start over.
    const second = new Browser(env);
    expect((await second.signIn(account.email, account.password)).body).toEqual({
      next: '/admin/2fa/setup',
    });
    const restart = await second.post('two-factor/enable', { password: account.password });
    const uri = restart.body!.totpURI as string;
    const codes = restart.body!.backupCodes as string[];
    expect(uri).not.toBe(abandonedUri);

    // The abandoned secret no longer works; the new one does.
    expect(
      (await second.post('two-factor/verify-totp', { code: codeFor(abandonedUri) })).body,
    ).toEqual({
      error: 'invalid_code',
    });
    expect((await second.post('two-factor/verify-totp', { code: codeFor(uri) })).status).toBe(200);
    expect(await second.state()).toMatchObject({ kind: 'authenticated' });
    expect(await first.state()).toEqual({ kind: 'anonymous' });

    // Recovery codes from the abandoned attempt are worthless.
    const challenge = new Browser(env);
    await challenge.signIn(account.email, account.password);
    expect(
      (await challenge.post('two-factor/verify-backup-code', { code: abandonedCodes[0] })).body,
    ).toEqual({ error: 'invalid_code' });
    expect((await challenge.post('two-factor/verify-backup-code', { code: codes[0] })).status).toBe(
      200,
    );
  });
});

describe('sign-in with two-factor authentication', () => {
  it('creates no session after the password alone', async () => {
    const account = await provision(t.db);
    const { totpURI } = await enrolledBrowser(env, account);
    const browser = new Browser(env);
    const result = await browser.signIn(account.email, account.password);

    expect(result.body).toEqual({ next: '/admin/2fa' });
    expect(await browser.state()).toEqual({ kind: 'anonymous' });
    // Only the enrollment session exists; the password step created none.
    expect(await sessionsOf(account.userId)).toHaveLength(1);
    expect([...browser.cookies.keys()]).toEqual(['better-auth.two_factor']);

    expect((await browser.post('two-factor/verify-totp', { code: '000000' })).body).toEqual({
      error: 'invalid_code',
    });
    const ok = await browser.post('two-factor/verify-totp', { code: codeFor(totpURI, 1) });
    expect(ok.body).toEqual({ next: '/admin' });
    expect(await browser.state()).toMatchObject({ kind: 'authenticated' });
  });

  it('rejects a second-factor attempt without a pending challenge', async () => {
    const result = await new Browser(env).post('two-factor/verify-totp', { code: '123456' });
    expect(result.status).toBe(401);
    expect(result.body).toEqual({ error: 'challenge_expired' });
  });

  it('accepts each recovery code once only', async () => {
    const account = await provision(t.db);
    const { backupCodes } = await enrolledBrowser(env, account);

    const first = new Browser(env);
    await first.signIn(account.email, account.password);
    expect(
      (await first.post('two-factor/verify-backup-code', { code: backupCodes[0] })).body,
    ).toEqual({
      next: '/admin',
    });
    expect(await first.state()).toMatchObject({ kind: 'authenticated' });

    const second = new Browser(env);
    await second.signIn(account.email, account.password);
    expect(
      (await second.post('two-factor/verify-backup-code', { code: backupCodes[0] })).body,
    ).toEqual({ error: 'invalid_code' });
    expect(
      (await second.post('two-factor/verify-backup-code', { code: backupCodes[1] })).status,
    ).toBe(200);
  });

  it('never honours "trust this device" (no second-factor bypass)', async () => {
    const account = await provision(t.db);
    const { totpURI } = await enrolledBrowser(env, account);
    const browser = new Browser(env);
    await browser.signIn(account.email, account.password);

    const rejected = await browser.post('two-factor/verify-totp', {
      code: codeFor(totpURI, 1),
      trustDevice: true,
    });
    expect(rejected.status).toBe(400);

    // A trust-device cookie, even a forged one, is never passed to Better Auth.
    await browser.post('two-factor/verify-totp', { code: codeFor(totpURI, 1) });
    expect([...browser.cookies.keys()].some((name) => name.includes('trust_device'))).toBe(false);
    const next = new Browser(env);
    next.cookies.set('better-auth.trust_device', 'forged');
    expect((await next.signIn(account.email, account.password)).body).toEqual({
      next: '/admin/2fa',
    });
  });

  it('locks the account after repeated wrong codes', async () => {
    const account = await provision(t.db);
    const { totpURI } = await enrolledBrowser(env, account);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const browser = new Browser(env);
      await browser.signIn(account.email, account.password);
      await browser.post('two-factor/verify-totp', { code: '000000' });
    }
    const browser = new Browser(env);
    await browser.signIn(account.email, account.password);
    const locked = await browser.post('two-factor/verify-totp', { code: codeFor(totpURI, 1) });
    expect(locked.status).toBe(429);
    expect(locked.body).toEqual({ error: 'locked' });
    expect(await browser.state()).toEqual({ kind: 'anonymous' });
  });
});

describe('sessions', () => {
  it('signing out deletes the session; the old cookie stops working', async () => {
    const account = await provision(t.db);
    const { browser } = await enrolledBrowser(env, account);
    const stolenCookie = browser.cookieHeader();

    expect((await browser.post('sign-out', {})).body).toEqual({ next: '/admin/login' });
    expect(await sessionsOf(account.userId)).toEqual([]);
    expect(await browser.state()).toEqual({ kind: 'anonymous' });

    const replay = new Browser(env);
    for (const pair of stolenCookie.split('; ')) {
      const [name = '', value = ''] = pair.split('=');
      replay.cookies.set(name, value);
    }
    expect(await replay.state()).toEqual({ kind: 'anonymous' });
  });

  it('rejects expired sessions', async () => {
    const account = await provision(t.db);
    const { browser } = await enrolledBrowser(env, account);
    await exec(
      t.db,
      "UPDATE auth_sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE user_id = ?",
      account.userId,
    );
    expect(await browser.state()).toEqual({ kind: 'anonymous' });
  });

  it('rejects revoked sessions immediately (no session cache)', async () => {
    const account = await provision(t.db);
    const { browser } = await enrolledBrowser(env, account);
    expect(await browser.state()).toMatchObject({ kind: 'authenticated' });
    await exec(t.db, 'DELETE FROM auth_sessions WHERE user_id = ?', account.userId);
    expect(await browser.state()).toEqual({ kind: 'anonymous' });
  });

  it('rejects a tampered session cookie', async () => {
    const account = await provision(t.db);
    const { browser } = await enrolledBrowser(env, account);
    const [name, value] = [...browser.cookies].find(([cookie]) =>
      cookie.endsWith('session_token'),
    )!;
    browser.cookies.set(name, `${value.slice(0, -4)}AAAA`);
    expect(await browser.state()).toEqual({ kind: 'anonymous' });
  });
});
