import { describe, expect, it } from 'vitest';

import { AuthConfigurationError, readAuthConfig } from '@/server/auth/config';

const secret = 'a'.repeat(32);

describe('readAuthConfig', () => {
  it('reads a valid local configuration (no Secure cookies on http)', () => {
    expect(
      readAuthConfig({ BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: 'http://localhost:4321' }),
    ).toEqual({ secret, origin: 'http://localhost:4321', secureCookies: false });
  });

  it('uses Secure cookies for https origins', () => {
    const config = readAuthConfig({
      BETTER_AUTH_SECRET: secret,
      BETTER_AUTH_URL: 'https://orpadolev.com',
    });
    expect(config).toMatchObject({ origin: 'https://orpadolev.com', secureCookies: true });
  });

  it.each([
    ['no env', undefined],
    ['missing secret', { BETTER_AUTH_URL: 'http://localhost:4321' }],
    ['short secret', { BETTER_AUTH_SECRET: 'x'.repeat(31), BETTER_AUTH_URL: 'http://a.test' }],
    ['non-string secret', { BETTER_AUTH_SECRET: 42, BETTER_AUTH_URL: 'http://a.test' }],
    ['missing URL', { BETTER_AUTH_SECRET: secret }],
    ['URL with a path', { BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: 'http://a.test/admin' }],
    [
      'URL with a trailing slash',
      { BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: 'http://a.test/' },
    ],
    ['URL with a query', { BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: 'http://a.test?x=1' }],
    ['URL with credentials', { BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: 'http://u:p@a.test' }],
    ['non-http URL', { BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: 'ftp://a.test' }],
    ['not a URL', { BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: 'localhost' }],
  ])('fails closed: %s', (_label, env) => {
    expect(() => readAuthConfig(env)).toThrow(AuthConfigurationError);
  });

  it('never puts the secret value into the error message', () => {
    const shortSecret = 'too-short-secret-value';
    try {
      readAuthConfig({ BETTER_AUTH_SECRET: shortSecret, BETTER_AUTH_URL: 'http://a.test' });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain(shortSecret);
    }
  });
});
