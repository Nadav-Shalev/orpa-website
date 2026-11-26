import { describe, expect, inject, it } from 'vitest';

import { totpFromUri } from '../support/totp';

// Authentication end to end over real HTTP: the built Worker on workerd (`astro preview`) with a
// temporary local D1 database and fake accounts created by the account CLI (global-setup.ts).

const baseUrl = inject('baseUrl');
const accounts = inject('accounts');

let ipCounter = 0;

/** A minimal browser: cookie jar, same-origin `Origin`, its own client IP. */
class Client {
  readonly cookies = new Map<string, string>();
  readonly ip = `198.51.100.${(ipCounter += 1)}`;

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetch(new URL(path, baseUrl), {
      redirect: 'manual',
      ...init,
      headers: { 'cf-connecting-ip': this.ip, ...(cookie ? { cookie } : {}), ...init.headers },
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair = ''] = header.split(';');
      const index = pair.indexOf('=');
      if (/max-age=0/i.test(header)) this.cookies.delete(pair.slice(0, index));
      else this.cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
    return response;
  }

  async post(endpoint: string, body: unknown, headers: Record<string, string> = {}) {
    const response = await this.request(`/api/auth/${endpoint}`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', origin: baseUrl, ...headers },
    });
    return { response, body: (await response.json()) as Record<string, unknown> };
  }

  signIn(account: { email: string; password: string }) {
    return this.post('sign-in/email', { email: account.email, password: account.password });
  }
}

const codeFor = (uri: string, step = 0) => totpFromUri(uri, Date.now() / 1000 + step * 30);

async function enroll(client: Client, account: { email: string; password: string }) {
  expect((await client.signIn(account)).body).toEqual({ next: '/admin/2fa/setup' });
  const enable = await client.post('two-factor/enable', { password: account.password });
  expect(enable.response.status).toBe(200);
  const totpURI = enable.body.totpURI as string;
  const backupCodes = enable.body.backupCodes as string[];
  expect((await client.post('two-factor/verify-totp', { code: codeFor(totpURI) })).body).toEqual({
    next: '/admin',
  });
  return { totpURI, backupCodes };
}

describe('anonymous visitors', () => {
  it('are sent from /admin and the setup page to the sign-in page', async () => {
    for (const path of ['/admin', '/admin/2fa/setup']) {
      const response = await new Client().request(path);
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('/admin/login');
    }
  });

  it('get 401 from the admin API', async () => {
    const response = await new Client().request('/api/admin/access-check');
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'session_expired' });
  });

  it('see a Hebrew, right-to-left, uncacheable, non-indexable sign-in page', async () => {
    const response = await new Client().request('/admin/login');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    const html = await response.text();
    expect(html).toMatch(/<html[^>]*\blang="he"/);
    expect(html).toMatch(/<html[^>]*\bdir="rtl"/);
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).toContain('כניסה לניהול האתר');
    expect(html).toContain('<astro-island');
  });
});

describe('the authentication API', () => {
  it('has no public sign-up or other unlisted endpoints', async () => {
    const client = new Client();
    for (const endpoint of ['sign-up/email', 'get-session', 'update-user', 'two-factor/disable']) {
      expect((await client.post(endpoint, {})).response.status).toBe(404);
    }
    expect((await client.request('/api/auth/sign-in/email')).status).toBe(405);
  });

  it('rejects wrong credentials without setting cookies', async () => {
    const result = await new Client().signIn({
      email: accounts.admin.email,
      password: 'not-the-password',
    });
    expect(result.response.status).toBe(401);
    expect(result.body).toEqual({ error: 'invalid_credentials' });
    expect(result.response.headers.getSetCookie()).toEqual([]);
  });

  it('rejects cross-origin requests (CSRF)', async () => {
    const result = await new Client().post(
      'sign-in/email',
      { email: accounts.admin.email, password: accounts.admin.password },
      { origin: 'https://evil.example' },
    );
    expect(result.response.status).toBe(403);
  });
});

describe('interrupted TOTP enrollment', () => {
  it('can be restarted from a new sign-in; the abandoned secret stops working', async () => {
    const account = accounts.interrupted;
    const first = new Client();
    await first.signIn(account);
    const abandoned = await first.post('two-factor/enable', { password: account.password });
    const abandonedUri = abandoned.body.totpURI as string;

    const second = new Client();
    expect((await second.signIn(account)).body).toEqual({ next: '/admin/2fa/setup' });
    expect((await second.request('/admin')).headers.get('location')).toBe('/admin/2fa/setup');
    expect((await second.request('/api/admin/access-check')).status).toBe(403);

    const setupPage = await second.request('/admin/2fa/setup');
    expect(setupPage.status).toBe(200);
    expect(await setupPage.text()).toContain(account.email);

    const restart = await second.post('two-factor/enable', { password: account.password });
    const uri = restart.body.totpURI as string;
    expect(uri).not.toBe(abandonedUri);
    expect(
      (await second.post('two-factor/verify-totp', { code: codeFor(abandonedUri) })).body,
    ).toEqual({ error: 'invalid_code' });
    expect(
      (await second.post('two-factor/verify-totp', { code: codeFor(uri) })).response.status,
    ).toBe(200);
    expect((await second.request('/admin')).status).toBe(200);
    // The first browser's password-only session was removed when enrollment completed.
    expect((await first.request('/admin')).headers.get('location')).toBe('/admin/login');
  });
});

describe('administrator: full sign-in lifecycle', () => {
  const account = accounts.admin;
  const client = new Client();
  let totpURI = '';
  let backupCodes: string[] = [];

  it('password alone gives no admin access, only enrollment', async () => {
    const result = await client.signIn(account);
    expect(result.body).toEqual({ next: '/admin/2fa/setup' });
    const cookie = result.response.headers
      .getSetCookie()
      .find((value) => value.includes('session_token='))!;
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Strict/);
    expect((await client.request('/admin')).headers.get('location')).toBe('/admin/2fa/setup');
    expect((await client.request('/api/admin/access-check')).status).toBe(403);
  });

  it('completes enrollment and reaches the admin area', async () => {
    const enable = await client.post('two-factor/enable', { password: account.password });
    totpURI = enable.body.totpURI as string;
    backupCodes = enable.body.backupCodes as string[];
    expect(backupCodes).toHaveLength(10);
    expect((await client.post('two-factor/verify-totp', { code: '000000' })).body).toEqual({
      error: 'invalid_code',
    });
    expect((await client.post('two-factor/verify-totp', { code: codeFor(totpURI) })).body).toEqual({
      next: '/admin',
    });

    const home = await client.request('/admin');
    expect(home.status).toBe(200);
    const html = await home.text();
    expect(html).toContain('Runtime admin');
    expect(html).toContain('ניהול מערכת');
    expect((await client.request('/api/admin/access-check')).status).toBe(200);
    expect((await client.request('/admin/login')).headers.get('location')).toBe('/admin');
  });

  it('signing out invalidates the session', async () => {
    const cookies = new Map(client.cookies);
    expect((await client.post('sign-out', {})).body).toEqual({ next: '/admin/login' });
    expect((await client.request('/admin')).headers.get('location')).toBe('/admin/login');
    expect((await client.request('/api/admin/access-check')).status).toBe(401);

    const replay = new Client();
    for (const [name, value] of cookies) replay.cookies.set(name, value);
    expect((await replay.request('/api/admin/access-check')).status).toBe(401);
  });

  it('signing in again requires the authenticator code', async () => {
    expect((await client.signIn(account)).body).toEqual({ next: '/admin/2fa' });
    expect((await client.request('/admin')).headers.get('location')).toBe('/admin/login');
    expect((await client.request('/admin/2fa')).status).toBe(200);
    expect((await client.post('two-factor/verify-totp', { code: '111111' })).body).toEqual({
      error: 'invalid_code',
    });
    // Next time step: Better Auth accepts one step after the current one.
    expect(
      (await client.post('two-factor/verify-totp', { code: codeFor(totpURI, 1) })).body,
    ).toEqual({ next: '/admin' });
    expect((await client.request('/admin')).status).toBe(200);
    await client.post('sign-out', {});
  });

  it('a recovery code works once', async () => {
    const first = new Client();
    await first.signIn(account);
    expect(
      (await first.post('two-factor/verify-backup-code', { code: backupCodes[0] })).body,
    ).toEqual({ next: '/admin' });
    expect((await first.request('/api/admin/access-check')).status).toBe(200);

    const second = new Client();
    await second.signIn(account);
    expect(
      (await second.post('two-factor/verify-backup-code', { code: backupCodes[0] })).body,
    ).toEqual({ error: 'invalid_code' });
    expect((await second.request('/api/admin/access-check')).status).toBe(401);
  });
});

describe('editor', () => {
  it('reaches the admin area but not administrator-only actions', async () => {
    const client = new Client();
    await enroll(client, accounts.editor);
    const home = await client.request('/admin');
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('עריכה ופרסום');

    const denied = await client.request('/api/admin/access-check');
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: 'forbidden' });
    const forged: Record<string, string>[] = [{ 'x-role': 'admin' }, { cookie: 'role=admin' }];
    for (const headers of forged) {
      const attempt = await client.request('/api/admin/access-check?role=admin', { headers });
      expect([401, 403]).toContain(attempt.status);
    }
  });
});
