import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { getAdminLabels } from '@/i18n/utils';
import { adminRoutes } from '@/integrations/admin-routes';
import {
  adminPaths,
  isEnrollmentResponse,
  isErrorResponse,
  isNextStepResponse,
} from '@/lib/admin-auth';

const root = fileURLToPath(new URL('../..', import.meta.url));

describe('auth response contract (runtime guards)', () => {
  it('accepts only known admin paths as the next step (no open redirect)', () => {
    expect(isNextStepResponse({ next: '/admin' })).toBe(true);
    expect(isNextStepResponse({ next: '/admin/2fa/setup' })).toBe(true);
    expect(isNextStepResponse({ next: 'https://evil.example' })).toBe(false);
    expect(isNextStepResponse({ next: '//evil.example' })).toBe(false);
    expect(isNextStepResponse({ next: '/he' })).toBe(false);
    expect(isNextStepResponse(null)).toBe(false);
  });

  it('validates enrollment data', () => {
    const valid = { totpURI: 'otpauth://totp/x?secret=ABC', backupCodes: ['a1', 'b2'] };
    expect(isEnrollmentResponse(valid)).toBe(true);
    expect(isEnrollmentResponse({ ...valid, totpURI: 'https://x' })).toBe(false);
    expect(isEnrollmentResponse({ ...valid, backupCodes: [] })).toBe(false);
    expect(isEnrollmentResponse({ ...valid, backupCodes: [1] })).toBe(false);
  });

  it('accepts only known error codes', () => {
    expect(isErrorResponse({ error: 'invalid_code' })).toBe(true);
    expect(isErrorResponse({ error: 'Invalid code' })).toBe(false);
    expect(isErrorResponse({ message: 'x' })).toBe(false);
  });
});

describe('injected admin routes', () => {
  it('cover every admin path', () => {
    expect(adminRoutes.map((route) => route.pattern).sort()).toEqual(
      Object.values(adminPaths).sort(),
    );
  });

  it.each(adminRoutes.map((route) => [route.pattern, route.entrypoint]))(
    '%s renders on demand from %s',
    (_pattern, entrypoint) => {
      const file = `${root}${entrypoint}`;
      expect(existsSync(file)).toBe(true);
      expect(readFileSync(file, 'utf8')).toMatch(/export const prerender = false;/);
    },
  );
});

describe('admin labels', () => {
  it('passes only admin.* strings to the islands, in both languages', () => {
    for (const locale of ['he', 'en'] as const) {
      const labels = getAdminLabels(locale);
      const keys = Object.keys(labels);
      expect(keys.length).toBeGreaterThan(40);
      expect(keys.every((key) => key.startsWith('admin.'))).toBe(true);
    }
    expect(getAdminLabels('he')['admin.signIn.submit']).toBe('כניסה');
    expect(getAdminLabels('en')['admin.signIn.submit']).toBe('Sign in');
  });
});
