import { describe, expect, it } from 'vitest';

import {
  clientIp,
  endpoints,
  handleAuthRequest,
  matchEndpoint,
  MAX_BODY_BYTES,
  readBody,
} from '@/server/auth/handler';

const origin = 'http://localhost:4321';

function post(path: string, body: string, headers: Record<string, string> = {}) {
  return new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, ...headers },
    body,
  });
}

describe('endpoint allowlist', () => {
  it('allows exactly five endpoints', () => {
    expect(Object.keys(endpoints).sort()).toEqual([
      'sign-in/email',
      'sign-out',
      'two-factor/enable',
      'two-factor/verify-backup-code',
      'two-factor/verify-totp',
    ]);
  });

  it.each(['/api/auth/sign-in/email', '/api/auth/sign-out', '/api/auth/two-factor/verify-totp'])(
    'matches %s',
    (path) => {
      expect(matchEndpoint(`${origin}${path}`)).not.toBeNull();
    },
  );

  it.each([
    '/api/auth/sign-up/email',
    '/api/auth/get-session',
    '/api/auth/update-user',
    '/api/auth/two-factor/disable',
    '/api/auth/two-factor/generate-backup-codes',
    '/api/auth/request-password-reset',
    '/api/auth/sign-in/social',
    '/api/auth/sign-in/EMAIL',
    '/api/auth/%73ign-in/email',
    '/api/auth//sign-in/email',
    '/api/auth/sign-in/email/extra',
    '/api/auth',
    '/api/other/sign-in/email',
  ])('rejects %s', (path) => {
    expect(matchEndpoint(`${origin}${path}`)).toBeNull();
  });
});

describe('request body validation', () => {
  const signIn = endpoints['sign-in/email'];

  it('accepts exactly the expected string fields', async () => {
    const result = await readBody(post('/x', '{"email":"a@b.test","password":"secret"}'), signIn);
    expect(result).toEqual({ ok: true, body: { email: 'a@b.test', password: 'secret' } });
  });

  it.each([
    ['extra key (trustDevice)', '{"email":"a@b.test","password":"x","trustDevice":true}'],
    ['extra key (rememberMe)', '{"email":"a@b.test","password":"x","rememberMe":false}'],
    ['extra key (callbackURL)', '{"email":"a@b.test","password":"x","callbackURL":"https://e.x"}'],
    ['missing key', '{"email":"a@b.test"}'],
    ['non-string value', '{"email":"a@b.test","password":123}'],
    ['empty password', '{"email":"a@b.test","password":""}'],
    ['too long password', JSON.stringify({ email: 'a@b.test', password: 'x'.repeat(129) })],
    ['array body', '[]'],
    ['invalid JSON', '{'],
    ['null', 'null'],
  ])('rejects %s', async (_label, body) => {
    expect(await readBody(post('/x', body), signIn)).toMatchObject({
      ok: false,
      error: 'invalid_request',
    });
  });

  it('rejects non-JSON content types (no simple-request CSRF)', async () => {
    const form = post('/x', 'email=a&password=b', {
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(await readBody(form, signIn)).toMatchObject({ ok: false, error: 'invalid_request' });
    const text = post('/x', '{"email":"a@b.test","password":"x"}', {
      'content-type': 'text/plain',
    });
    expect(await readBody(text, signIn)).toMatchObject({ ok: false, error: 'invalid_request' });
  });

  it('rejects oversized bodies', async () => {
    const big = JSON.stringify({
      email: 'a@b.test',
      password: 'x',
      pad: 'y'.repeat(MAX_BODY_BYTES),
    });
    expect(await readBody(post('/x', big), signIn)).toMatchObject({
      ok: false,
      status: 413,
      error: 'payload_too_large',
    });
  });

  it('accepts only `{}` for sign-out', async () => {
    expect(await readBody(post('/x', '{}'), endpoints['sign-out'])).toEqual({ ok: true, body: {} });
    expect(await readBody(post('/x', '{"all":true}'), endpoints['sign-out'])).toMatchObject({
      ok: false,
    });
  });
});

describe('client IP', () => {
  const withIp = (value?: string) =>
    new Request(origin, value ? { headers: { 'cf-connecting-ip': value } } : {});

  it('reads CF-Connecting-IP (set by Cloudflare at the edge)', () => {
    expect(clientIp(withIp('203.0.113.7'))).toBe('203.0.113.7');
    expect(clientIp(withIp('2001:DB8::1'))).toBe('2001:db8::1');
  });

  it('ignores X-Forwarded-For and malformed values', () => {
    const forwarded = new Request(origin, { headers: { 'x-forwarded-for': '198.51.100.1' } });
    expect(clientIp(forwarded)).toBe('unknown');
    expect(clientIp(withIp('203.0.113.7, 10.0.0.1'))).toBe('unknown');
    expect(clientIp(withIp('<script>'))).toBe('unknown');
    expect(clientIp(withIp())).toBe('unknown');
  });
});

describe('handleAuthRequest without a database or configuration', () => {
  it('answers 404 for anything outside the allowlist', async () => {
    const response = await handleAuthRequest(post('/api/auth/sign-up/email', '{}'), {});
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
  });

  it('answers 405 for other methods on an allowlisted path', async () => {
    const response = await handleAuthRequest(new Request(`${origin}/api/auth/sign-out`), {});
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
  });

  it('fails closed with 503 when authentication is not configured', async () => {
    const response = await handleAuthRequest(
      post('/api/auth/sign-in/email', '{"email":"a@b.test","password":"x"}'),
      {},
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'unavailable' });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
