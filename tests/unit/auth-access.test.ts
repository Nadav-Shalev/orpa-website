import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { adminRoutes } from '@/integrations/admin-routes';
import {
  authorize,
  decideAccess,
  decisionResponse,
  isSameOriginRequest,
  routeAccess,
  securityHeaders,
  withSecurityHeaders,
} from '@/server/auth/access';
import type { AuthState } from '@/server/auth/session';

const root = fileURLToPath(new URL('../..', import.meta.url));
const origin = 'http://localhost:4321';

const user = { id: 'u1', name: 'User', email: 'user@example.test' };
const states = {
  anonymous: { kind: 'anonymous' },
  enrollment: { kind: 'enrollment_required', user },
  forbidden: { kind: 'forbidden', user },
  editor: {
    kind: 'authenticated',
    user: { ...user, role: 'editor' },
    permissions: ['admin.access'],
  },
  admin: {
    kind: 'authenticated',
    user: { ...user, role: 'admin' },
    permissions: ['admin.access', 'settings.manage'],
  },
} satisfies Record<string, AuthState>;

describe('route classification (deny by default)', () => {
  it.each([
    ['/api/health', 'public'],
    ['/api/auth/[...all]', 'public'],
    ['/[locale]/[...slug]', 'public'],
    ['/404', 'public'],
    ['/admin/login', 'sign-in'],
    ['/admin/2fa', 'sign-in'],
    ['/admin/2fa/setup', 'enrollment'],
    ['/admin', 'protected'],
    ['/api/admin/access-check', 'protected'],
    // Anything not listed is protected — including routes that do not exist yet.
    ['/api/admin/future-endpoint', 'protected'],
    ['/api/documents/[id]', 'protected'],
    ['/ADMIN/login', 'protected'],
  ])('%s → %s', (pattern, expected) => {
    expect(routeAccess(pattern)).toBe(expected);
  });

  it('classifies every on-demand route that exists in the project', () => {
    // src/pages: every route file that opts out of prerendering must be listed or protected.
    const pagesDir = join(root, 'src', 'pages');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else files.push(path);
      }
    };
    walk(pagesDir);
    const onDemand = files
      .filter((file) => /export const prerender = false/.test(readFileSync(file, 'utf8')))
      .map((file) =>
        relative(pagesDir, file)
          .replace(/\\/g, '/')
          .replace(/\.(ts|astro)$/, ''),
      )
      .map((path) => `/${path}`);
    expect(onDemand.sort()).toEqual([
      '/[locale]/[...slug]',
      '/api/admin/access-check',
      '/api/admin/content/[...path]',
      '/api/auth/[...all]',
      '/api/health',
    ]);
    expect(routeAccess('/api/health')).toBe('public');
    expect(routeAccess('/api/auth/[...all]')).toBe('public');
    expect(routeAccess('/api/admin/access-check')).toBe('protected');
    // ORPA-004 content API: protected by default (full session + same-origin writes).
    expect(routeAccess('/api/admin/content/[...path]')).toBe('protected');
    // ORPA-004 published CMS pages: public on purpose (published, non-archived content only).
    expect(routeAccess('/[locale]/[...slug]')).toBe('public');

    // Injected admin pages: exactly sign-in, challenge, enrollment, and the protected home.
    expect(adminRoutes.map(({ pattern }) => [pattern, routeAccess(pattern)])).toEqual([
      ['/admin', 'protected'],
      ['/admin/login', 'sign-in'],
      ['/admin/2fa', 'sign-in'],
      ['/admin/2fa/setup', 'enrollment'],
    ]);
  });
});

describe('access decisions', () => {
  it.each([
    // [access, state, isApi, expected]
    ['protected', 'anonymous', false, { type: 'redirect', location: '/admin/login' }],
    ['protected', 'anonymous', true, { type: 'deny', status: 401 }],
    ['protected', 'enrollment_required', false, { type: 'redirect', location: '/admin/2fa/setup' }],
    ['protected', 'enrollment_required', true, { type: 'deny', status: 403 }],
    ['protected', 'forbidden', false, { type: 'deny', status: 403 }],
    ['protected', 'forbidden', true, { type: 'deny', status: 403 }],
    ['protected', 'authenticated', false, { type: 'allow' }],
    ['protected', 'authenticated', true, { type: 'allow' }],
    ['sign-in', 'anonymous', false, { type: 'allow' }],
    ['sign-in', 'enrollment_required', false, { type: 'redirect', location: '/admin/2fa/setup' }],
    ['sign-in', 'authenticated', false, { type: 'redirect', location: '/admin' }],
    ['sign-in', 'forbidden', false, { type: 'deny', status: 403 }],
    ['enrollment', 'anonymous', false, { type: 'redirect', location: '/admin/login' }],
    ['enrollment', 'enrollment_required', false, { type: 'allow' }],
    ['enrollment', 'authenticated', false, { type: 'redirect', location: '/admin' }],
    ['enrollment', 'forbidden', false, { type: 'deny', status: 403 }],
  ] as const)('%s + %s (api: %s) → %j', (access, state, isApi, expected) => {
    expect(decideAccess(access, state, isApi)).toEqual(expected);
  });

  it('authorizes only fully authenticated sessions with the permission', () => {
    expect(authorize(undefined, 'settings.manage')).toEqual({ ok: false, status: 401 });
    expect(authorize(states.anonymous, 'settings.manage')).toEqual({ ok: false, status: 401 });
    expect(authorize(states.enrollment, 'admin.access')).toEqual({ ok: false, status: 403 });
    expect(authorize(states.forbidden, 'admin.access')).toEqual({ ok: false, status: 403 });
    expect(authorize(states.editor, 'settings.manage')).toEqual({ ok: false, status: 403 });
    expect(authorize(states.editor, 'content.edit')).toEqual({ ok: true });
    expect(authorize(states.admin, 'settings.manage')).toEqual({ ok: true });
  });

  it('checks the role itself, not the permission list carried in the state', () => {
    const tampered = { ...states.editor, permissions: ['settings.manage'] } as AuthState;
    expect(authorize(tampered, 'settings.manage')).toEqual({ ok: false, status: 403 });
  });

  it('builds redirect and denial responses with security headers', async () => {
    const redirect = decisionResponse({ type: 'redirect', location: '/admin/login' }, false);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('location')).toBe('/admin/login');
    expect(redirect.headers.get('cache-control')).toBe('no-store');

    const api = decisionResponse({ type: 'deny', status: 401 }, true);
    expect(api.status).toBe(401);
    expect(await api.json()).toEqual({ error: 'session_expired' });
    expect(api.headers.get('x-frame-options')).toBe('DENY');
  });
});

describe('origin checks (CSRF)', () => {
  const request = (headers: Record<string, string>) =>
    new Request(`${origin}/api/x`, { method: 'POST', headers });

  it('accepts same-origin requests', () => {
    expect(isSameOriginRequest(request({ origin }), origin)).toBe(true);
    expect(isSameOriginRequest(request({ origin, 'sec-fetch-site': 'same-origin' }), origin)).toBe(
      true,
    );
  });

  it.each([
    ['no Origin header', {}],
    ['another origin', { origin: 'https://evil.example' }],
    ['another port', { origin: 'http://localhost:4322' }],
    ['the string "null"', { origin: 'null' }],
    ['cross-site fetch metadata', { origin, 'sec-fetch-site': 'cross-site' }],
    ['same-site (subdomain) fetch metadata', { origin, 'sec-fetch-site': 'same-site' }],
  ])('rejects %s', (_label, headers) => {
    expect(isSameOriginRequest(request(headers), origin)).toBe(false);
  });
});

describe('security headers', () => {
  it('adds no-store, noindex, nosniff, and anti-framing headers', () => {
    const response = withSecurityHeaders(new Response('x'));
    for (const [name, value] of Object.entries(securityHeaders)) {
      expect(response.headers.get(name)).toBe(value);
    }
  });

  it('copies responses whose headers are immutable', () => {
    const immutable = Response.redirect('http://localhost/x', 302);
    const response = withSecurityHeaders(immutable);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.status).toBe(302);
  });
});
