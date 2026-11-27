import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { can } from '@/server/auth/roles';
import { rateLimitBucketKey } from '@/server/auth/limiter';
import { contentRoutes, contentWriteLimit } from '@/server/content/handler';
import type { AuthState } from '@/server/auth/session';

import { enrolledBrowser, provision } from './auth-helpers';
import { ContentApi, signedIn, snapshotContent } from './content-helpers';
import { createTestDatabase, exec, uid, type TestDatabase } from './helpers';

// Authorization and HTTP behaviour of the content API (src/server/content/handler.ts).

let t: TestDatabase;
let api: ContentApi;

beforeAll(async () => {
  t = await createTestDatabase();
  api = new ContentApi(t.db, signedIn());
});

afterAll(async () => {
  await t?.dispose();
});

/** The documented permission matrix (docs/ORPA-004_PLAN.md §9), one entry per route. */
const expectedRoutes: Record<string, string> = {
  'GET documents': 'content.edit',
  'POST documents': 'content.edit',
  'GET documents/:documentId': 'content.edit',
  'POST documents/:documentId/locales': 'content.edit',
  'POST documents/:documentId/archive': 'content.archive',
  'POST documents/:documentId/unarchive': 'content.archive',
  'GET locales/:localeId': 'content.edit',
  'PUT locales/:localeId/draft': 'content.edit',
  'PATCH locales/:localeId/route': 'content.edit',
  'POST locales/:localeId/publish': 'content.publish',
  'POST locales/:localeId/unpublish': 'content.publish',
  'POST locales/:localeId/checkpoints': 'content.edit',
  'GET locales/:localeId/revisions': 'content.edit',
  'GET locales/:localeId/revisions/:revisionId': 'content.edit',
  'POST locales/:localeId/revisions/:revisionId/restore': 'content.edit',
  'POST locales/:localeId/translation/approve': 'translations.review',
  'POST locales/:localeId/translation/detach': 'translations.review',
  'GET categories': 'content.edit',
  'POST categories': 'content.publish',
  'PATCH categories/:categoryId': 'content.publish',
  'POST categories/:categoryId/archive': 'content.publish',
  'POST categories/:categoryId/unarchive': 'content.publish',
};

describe('route table', () => {
  it('matches the documented permission matrix exactly', () => {
    const actual = Object.fromEntries(
      contentRoutes.map((route) => [`${route.method} ${route.pattern}`, route.permission]),
    );
    expect(actual).toEqual(expectedRoutes);
  });

  it('grants every content route to both the Administrator and the Editor', () => {
    for (const route of contentRoutes) {
      expect(can('admin', route.permission), route.pattern).toBe(true);
      expect(can('editor', route.permission), route.pattern).toBe(true);
    }
  });
});

describe('authentication and authorization', () => {
  const states: [string, AuthState | undefined, number, string][] = [
    ['no session', undefined, 401, 'session_expired'],
    ['anonymous', { kind: 'anonymous' }, 401, 'session_expired'],
    [
      'enrollment pending',
      { kind: 'enrollment_required', user: { id: 'u', name: 'u', email: 'u@example.test' } },
      403,
      'forbidden',
    ],
    [
      'unknown role',
      { kind: 'forbidden', user: { id: 'u', name: 'u', email: 'u@example.test' } },
      403,
      'forbidden',
    ],
  ];

  for (const [label, state, status, error] of states) {
    it(`denies every route to: ${label}`, async () => {
      const client = api.as(state);
      const before = await snapshotContent(t.db);
      for (const route of contentRoutes) {
        const path = route.pattern.replace(/:[a-zA-Z]+/g, 'dev-x');
        const result = await client.call(
          route.method,
          path,
          route.method === 'GET' ? undefined : {},
        );
        expect(result, `${route.method} ${path}`).toMatchObject({ status, body: { error } });
      }
      expect(await snapshotContent(t.db)).toEqual(before);
    });
  }

  it('allows administrators and editors', async () => {
    for (const role of ['admin', 'editor'] as const) {
      const result = await api.as(signedIn(role)).get('documents');
      expect(result.status).toBe(200);
    }
  });

  it('works with a real two-factor session resolved from D1 (role from the database)', async () => {
    const account = await provision(t.db, 'editor');
    const { browser } = await enrolledBrowser(api.env, account);
    const state = await browser.state();
    expect(state.kind).toBe('authenticated');
    const client = api.as(state);
    const { documentId } = await client.createDocument();
    const events = await t.db
      .prepare('SELECT actor_id FROM audit_events WHERE entity_id = ?')
      .bind(documentId)
      .all<{ actor_id: string }>();
    expect(events.results).toEqual([{ actor_id: account.userId }]);
  });
});

describe('request handling', () => {
  it('answers 404 for unknown paths, odd ids, and encoded paths', async () => {
    for (const path of [
      'unknown',
      'documents/a/b/c',
      'documents/bad%20id',
      'documents/a_b',
      'documents/',
      `documents/${'x'.repeat(65)}`,
    ]) {
      expect((await api.get(path)).status, path).toBe(404);
    }
  });

  it('answers 405 with Allow for a known path and the wrong method', async () => {
    const result = await api.call('DELETE', 'documents');
    expect(result.status).toBe(405);
    expect(result.body).toEqual({ error: 'method_not_allowed' });
    expect(result.headers.get('allow')).toBe('GET, POST');
  });

  it('requires a JSON body with exactly the expected keys', async () => {
    const valid = { id: crypto.randomUUID(), type: 'article', locale: 'he', slug: uid('h') };
    expect(
      (await api.call('POST', 'documents', JSON.stringify(valid), { 'content-type': 'text/plain' }))
        .body,
    ).toEqual({ error: 'invalid_request' });
    expect((await api.call('POST', 'documents', '{not json')).body).toEqual({
      error: 'invalid_request',
    });
    const extra = await api.post('documents', { ...valid, role: 'admin' });
    expect(extra.status).toBe(400);
    expect(extra.body.issues).toEqual([{ path: ['role'], code: 'unrecognized_key' }]);
    expect((await api.post('documents', { ...valid, id: 'not-a-uuid' })).status).toBe(400);
  });

  it('rejects oversized bodies with 413', async () => {
    const huge = JSON.stringify({ id: crypto.randomUUID(), padding: 'x'.repeat(310 * 1024) });
    expect((await api.call('POST', 'documents', huge)).status).toBe(413);
    const declared = await api.call('POST', 'documents', '{}', {
      'content-length': String(400 * 1024),
    });
    expect(declared.status).toBe(413);
  });

  it('sends admin security headers on every response', async () => {
    for (const result of [await api.get('documents'), await api.get('unknown')]) {
      expect(result.headers.get('cache-control')).toBe('no-store');
      expect(result.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(result.headers.get('x-content-type-options')).toBe('nosniff');
    }
  });

  it('fails closed with 503 when the configuration is missing', async () => {
    const client = new ContentApi(t.db, signedIn(), api.clock, {
      ...api.env,
      BETTER_AUTH_SECRET: '',
    });
    expect((await client.get('documents')).body).toEqual({ error: 'unavailable' });
  });

  it('limits state-changing requests per user (generous window), never reads', async () => {
    const user = signedIn('editor');
    const client = api.as(user);
    const key = await rateLimitBucketKey(
      api.env.BETTER_AUTH_SECRET,
      contentWriteLimit.scope,
      user.kind === 'authenticated' ? user.user.id : '',
    );
    await exec(
      t.db,
      'INSERT INTO auth_rate_limits (key, window_start_ms, count) VALUES (?, ?, ?)',
      key,
      Date.now(),
      contentWriteLimit.max,
    );
    const limited = await client.post('documents', {
      id: crypto.randomUUID(),
      type: 'article',
      locale: 'he',
      slug: uid('limited'),
    });
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ error: 'rate_limited' });
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await client.get('documents')).status).toBe(200);
    expect(contentWriteLimit.max).toBeGreaterThanOrEqual(1200);
  });
});
