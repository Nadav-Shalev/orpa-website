import { createHash } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { handleAccessCheck } from '@/server/auth/access-check';
import { guardRequest } from '@/server/auth/guard';
import { endpoints, rateLimits } from '@/server/auth/handler';
import { hit, rateLimitBucketKey } from '@/server/auth/limiter';
import type { AuthState } from '@/server/auth/session';
import { getAuthContext } from '@/server/auth/session';
import { queryAll, queryFirst } from '@/server/db/query';

import { secretFromOtpauthUri } from '../support/totp';
import {
  authEnv,
  Browser,
  codeFor,
  enrolledBrowser,
  provision,
  TEST_ORIGIN,
  type AuthEnv,
} from './auth-helpers';
import { createTestDatabase, exec, type TestDatabase } from './helpers';

let t: TestDatabase;
let env: AuthEnv;

beforeAll(async () => {
  t = await createTestDatabase();
  env = authEnv(t.db);
});
afterAll(() => t.dispose());

/** Runs a request through the middleware guard (as src/middleware.ts does). */
async function guarded(
  routePattern: string,
  browser: Browser | null,
  init: { method?: string; headers?: Record<string, string>; url?: string } = {},
) {
  const locals: { auth?: AuthState } = {};
  const request = new Request(init.url ?? `${TEST_ORIGIN}${routePattern}`, {
    method: init.method ?? 'GET',
    headers: { ...(browser ? browser.headers() : {}), ...init.headers },
  });
  const response = await guardRequest({ request, routePattern, locals }, env, async () =>
    routePattern === '/api/admin/access-check'
      ? handleAccessCheck(locals.auth)
      : new Response('page', { status: 200 }),
  );
  return { response, locals };
}

describe('the API surface', () => {
  it('answers 404 for every Better Auth endpoint outside the allowlist', async () => {
    const { auth } = getAuthContext(env);
    const allowed = new Set(Object.keys(endpoints).map((name) => `/${name}`));
    const paths = new Set<string>();
    for (const endpoint of Object.values(auth.api) as { path?: unknown }[]) {
      if (typeof endpoint.path === 'string' && !endpoint.path.includes(':')) {
        paths.add(endpoint.path);
      }
    }
    // Sanity: the list really comes from Better Auth (sign-up, 2FA disable, ...).
    expect(paths.has('/sign-up/email')).toBe(true);
    expect(paths.has('/two-factor/disable')).toBe(true);

    const browser = new Browser(env);
    for (const path of paths) {
      if (allowed.has(path)) continue;
      const result = await browser.post(path.slice(1), {});
      expect(result.status, path).toBe(404);
    }
  });

  it('blocks role escalation through the profile endpoint at both layers', async () => {
    const editor = await provision(t.db, 'editor');
    const { browser } = await enrolledBrowser(env, editor);
    expect((await browser.post('update-user', { role: 'admin' })).status).toBe(404);

    const { auth } = getAuthContext(env);
    const direct = await auth.handler(
      new Request(`${TEST_ORIGIN}/api/auth/update-user`, {
        method: 'POST',
        headers: { ...browser.headers(), 'content-type': 'application/json', origin: TEST_ORIGIN },
        body: JSON.stringify({ role: 'admin' }),
      }),
    );
    expect(direct.status).toBe(400);
    expect(((await direct.json()) as { code: string }).code).toBe('FIELD_NOT_ALLOWED');
    const row = await queryFirst<{ role: string }>(t.db, 'SELECT role FROM users WHERE id = ?', [
      editor.userId,
    ]);
    expect(row?.role).toBe('editor');
  });
});

describe('CSRF / origin protection', () => {
  it('rejects cross-origin and origin-less requests at the wrapper', async () => {
    const account = await provision(t.db);
    const browser = new Browser(env);
    const crossOrigin: Record<string, string>[] = [
      { origin: 'https://evil.example' },
      { origin: 'null' },
      { 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of crossOrigin) {
      const result = await browser.post(
        'sign-in/email',
        { email: account.email, password: account.password },
        headers,
      );
      expect(result.status).toBe(403);
    }
    const noOrigin = await new Browser(env).post(
      'sign-in/email',
      { email: account.email, password: account.password },
      { origin: '' },
    );
    expect(noOrigin.status).toBe(403);
  });

  it('is also enforced by Better Auth itself for cookie-bearing requests', async () => {
    const account = await provision(t.db);
    const { browser } = await enrolledBrowser(env, account);
    const { auth } = getAuthContext(env);
    const response = await auth.handler(
      new Request(`${TEST_ORIGIN}/api/auth/sign-out`, {
        method: 'POST',
        headers: {
          ...browser.headers(),
          'content-type': 'application/json',
          origin: 'https://evil.example',
        },
        body: '{}',
      }),
    );
    expect(response.status).toBe(403);
    expect(await browser.state()).toMatchObject({ kind: 'authenticated' });
  });

  it('rejects state-changing admin API requests from other origins', async () => {
    const account = await provision(t.db);
    const { browser } = await enrolledBrowser(env, account);
    const { response } = await guarded('/api/admin/access-check', browser, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(response.status).toBe(403);
  });
});

describe('cookies', () => {
  it('are HttpOnly, SameSite=Strict, host-only on http (local development)', async () => {
    const account = await provision(t.db);
    const result = await new Browser(env).signIn(account.email, account.password);
    const cookie = result.setCookies.find((value) => value.includes('session_token='))!;
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Strict/);
    expect(cookie).toMatch(/; Path=\//);
    expect(cookie).not.toMatch(/Domain=/i);
    expect(cookie).not.toMatch(/; Secure/);
  });

  it('are Secure with the __Secure- prefix on https (production)', async () => {
    const httpsEnv = authEnv(t.db, 'https://admin.example.test');
    const account = await provision(t.db);
    const browser = new Browser(httpsEnv);
    const result = await browser.signIn(account.email, account.password);
    const cookie = result.setCookies.find((value) => value.includes('session_token='))!;
    expect(cookie).toMatch(/^__Secure-better-auth\.session_token=/);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Strict/);
  });

  it('never appear in response bodies (no session tokens in JSON)', async () => {
    const account = await provision(t.db);
    const browser = new Browser(env);
    const signIn = await browser.signIn(account.email, account.password);
    const token = [...browser.cookies].find(([name]) => name.endsWith('session_token'))![1];
    expect(JSON.stringify(signIn.body)).not.toContain(token.split('.')[0]);
    expect(signIn.headers.get('cache-control')).toBe('no-store');
  });
});

describe('rate limiting', () => {
  it('limits sign-in attempts per email, also for unknown emails', async () => {
    const email = 'limited@example.test';
    const statuses: number[] = [];
    for (let attempt = 0; attempt < rateLimits.signInPerEmail.max + 2; attempt += 1) {
      // A new IP each time: only the per-email bucket applies.
      statuses.push((await new Browser(env).signIn(email, 'wrong-password')).status);
    }
    expect(statuses.slice(0, rateLimits.signInPerEmail.max).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(rateLimits.signInPerEmail.max)).toEqual([429, 429]);
  });

  it('never lets a concurrent burst exceed the limit', async () => {
    const browser = new Browser(env);
    const burst = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        browser.signIn(`burst-${index}@example.test`, 'wrong-password'),
      ),
    );
    const allowed = burst.filter((result) => result.status !== 429);
    expect(allowed).toHaveLength(rateLimits.signInPerIp.max);
    const limited = burst.find((result) => result.status === 429)!;
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('limits second-factor attempts per IP', async () => {
    const browser = new Browser(env);
    const statuses: number[] = [];
    for (let attempt = 0; attempt < rateLimits.secondFactorPerIp.max + 1; attempt += 1) {
      statuses.push((await browser.post('two-factor/verify-totp', { code: '123456' })).status);
    }
    expect(statuses.at(-1)).toBe(429);
  });

  it('starts a new window when the old one ends', async () => {
    const rule = { scope: 'test:window', windowSeconds: 60, max: 2 };
    const start = 1_000_000;
    expect((await hit(t.db, env.BETTER_AUTH_SECRET, rule, 'x', start)).limited).toBe(false);
    expect((await hit(t.db, env.BETTER_AUTH_SECRET, rule, 'x', start + 1)).limited).toBe(false);
    expect((await hit(t.db, env.BETTER_AUTH_SECRET, rule, 'x', start + 2)).limited).toBe(true);
    expect((await hit(t.db, env.BETTER_AUTH_SECRET, rule, 'x', start + 60_001)).limited).toBe(
      false,
    );
  });

  it('stores only keyed HMACs — never an email, an IP, or a plain hash of them', async () => {
    const browser = new Browser(env, '198.51.100.77');
    const email = 'privacy@example.test';
    await browser.signIn(email, 'wrong-password');
    const keys = (await queryAll<{ key: string }>(t.db, 'SELECT key FROM auth_rate_limits')).map(
      (row) => row.key,
    );
    const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
    for (const forbidden of [
      email,
      '198.51.100.77',
      sha256(email),
      sha256('198.51.100.77'),
      sha256(`sign-in:email:${email}`),
    ]) {
      expect(keys).not.toContain(forbidden);
    }
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(keys).toContain(
      await rateLimitBucketKey(env.BETTER_AUTH_SECRET, rateLimits.signInPerEmail.scope, email),
    );
  });
});

describe('secrets at rest and in logs', () => {
  it('stores the TOTP secret and recovery codes encrypted', async () => {
    const account = await provision(t.db);
    const { totpURI, backupCodes } = await enrolledBrowser(env, account);
    const row = await queryFirst<{ secret: string; backup_codes: string }>(
      t.db,
      'SELECT secret, backup_codes FROM auth_two_factors WHERE user_id = ?',
      [account.userId],
    );
    const base32 = new URL(totpURI).searchParams.get('secret')!;
    expect(row?.secret).not.toContain(base32);
    expect(row?.secret).not.toContain(secretFromOtpauthUri(totpURI).toString('utf8'));
    for (const code of backupCodes) expect(row?.backup_codes).not.toContain(code);
    const account2 = await queryFirst<{ password: string }>(
      t.db,
      'SELECT password FROM auth_accounts WHERE user_id = ?',
      [account.userId],
    );
    expect(account2?.password).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
  });

  it('logs no password, email, code, secret, or token during the whole flow', async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => lines.push(args.map(String).join(' '));
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(capture),
    );
    try {
      const account = await provision(t.db);
      // A password typed into the email field must not end up in the logs either.
      await new Browser(env).signIn(account.password, account.password);
      await new Browser(env).signIn(account.email, 'Wrong-Password-123');
      const { browser, totpURI, backupCodes } = await enrolledBrowser(env, account);
      await browser.post('sign-out', {});
      const challenge = new Browser(env);
      await challenge.signIn(account.email, account.password);
      await challenge.post('two-factor/verify-totp', { code: '000000' });
      await challenge.post('two-factor/verify-backup-code', { code: backupCodes[0] });
      await new Browser(env).post('two-factor/verify-totp', { code: codeFor(totpURI) });

      const output = lines.join('\n');
      const forbidden = [
        account.password,
        account.email,
        'Wrong-Password-123',
        new URL(totpURI).searchParams.get('secret')!,
        ...backupCodes,
        env.BETTER_AUTH_SECRET,
        ...[...challenge.cookies.values()],
      ];
      for (const value of forbidden) expect(output).not.toContain(value);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('server-side authorization', () => {
  it('admin-only endpoint: anonymous 401, enrollment 403, editor 403, admin 200', async () => {
    expect((await guarded('/api/admin/access-check', null)).response.status).toBe(401);

    const pending = await provision(t.db);
    const pendingBrowser = new Browser(env);
    await pendingBrowser.signIn(pending.email, pending.password);
    expect((await guarded('/api/admin/access-check', pendingBrowser)).response.status).toBe(403);

    const editor = await enrolledBrowser(env, await provision(t.db, 'editor'));
    const editorResponse = (await guarded('/api/admin/access-check', editor.browser)).response;
    expect(editorResponse.status).toBe(403);
    expect(await editorResponse.json()).toEqual({ error: 'forbidden' });

    const admin = await enrolledBrowser(env, await provision(t.db, 'admin'));
    const adminResponse = (await guarded('/api/admin/access-check', admin.browser)).response;
    expect(adminResponse.status).toBe(200);
    expect(await adminResponse.json()).toEqual({ status: 'ok' });
    expect(adminResponse.headers.get('cache-control')).toBe('no-store');
  });

  it('ignores anything the browser says about roles', async () => {
    const editor = await enrolledBrowser(env, await provision(t.db, 'editor'));
    const attempts: { headers?: Record<string, string>; url?: string }[] = [
      { headers: { 'x-role': 'admin', 'x-user-role': 'admin', 'x-permissions': '*' } },
      { url: `${TEST_ORIGIN}/api/admin/access-check?role=admin` },
      {
        headers: { cookie: `${editor.browser.cookieHeader()}; role=admin; better-auth.role=admin` },
      },
    ];
    for (const attempt of attempts) {
      expect(
        (await guarded('/api/admin/access-check', editor.browser, attempt)).response.status,
      ).toBe(403);
    }
  });

  it('reads the role from the database on every request', async () => {
    const editor = await provision(t.db, 'editor');
    const { browser } = await enrolledBrowser(env, editor);
    expect((await guarded('/api/admin/access-check', browser)).response.status).toBe(403);
    await exec(t.db, "UPDATE users SET role = 'admin' WHERE id = ?", editor.userId);
    expect((await guarded('/api/admin/access-check', browser)).response.status).toBe(200);
    await exec(t.db, "UPDATE users SET role = 'editor' WHERE id = ?", editor.userId);
    expect((await guarded('/api/admin/access-check', browser)).response.status).toBe(403);
  });

  it('protects admin pages and unknown on-demand routes by default', async () => {
    const anonymous = await guarded('/admin', null);
    expect(anonymous.response.status).toBe(302);
    expect(anonymous.response.headers.get('location')).toBe('/admin/login');
    expect((await guarded('/some/future/route', null)).response.status).toBe(302);
    expect((await guarded('/api/some-future-api', null)).response.status).toBe(401);

    const pending = await provision(t.db);
    const pendingBrowser = new Browser(env);
    await pendingBrowser.signIn(pending.email, pending.password);
    const setup = await guarded('/admin', pendingBrowser);
    expect(setup.response.headers.get('location')).toBe('/admin/2fa/setup');
    expect((await guarded('/admin/2fa/setup', pendingBrowser)).response.status).toBe(200);

    const admin = await enrolledBrowser(env, await provision(t.db, 'admin'));
    const home = await guarded('/admin', admin.browser);
    expect(home.response.status).toBe(200);
    expect(home.locals.auth).toMatchObject({ kind: 'authenticated', user: { role: 'admin' } });
    expect(home.response.headers.get('x-frame-options')).toBe('DENY');
    expect((await guarded('/admin/login', admin.browser)).response.headers.get('location')).toBe(
      '/admin',
    );
  });

  it('fails closed when authentication is misconfigured', async () => {
    const request = new Request(`${TEST_ORIGIN}/admin`);
    const response = await guardRequest(
      { request, routePattern: '/admin', locals: {} },
      { DB: t.db },
      async () => new Response('should not render'),
    );
    expect(response.status).toBe(503);
  });
});
