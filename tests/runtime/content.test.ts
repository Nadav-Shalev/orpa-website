import { beforeAll, describe, expect, inject, it } from 'vitest';

import { totpFromUri } from '../support/totp';

// The content engine end to end over real HTTP: the built Worker on workerd (`astro preview`),
// a temporary local D1 database, and an editor account created by the account CLI. Proves that a
// publication is visible on the next request without a build or deployment (owner requirement).

const baseUrl = inject('baseUrl');
const accounts = inject('accounts');

let ipCounter = 0;

/** A minimal browser: cookie jar, same-origin `Origin`, its own client IP. */
class Client {
  readonly cookies = new Map<string, string>();
  readonly ip = `192.0.2.${(ipCounter += 1)}`;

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

  async auth(endpoint: string, body: unknown) {
    const response = await this.request(`/api/auth/${endpoint}`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', origin: baseUrl },
    });
    return (await response.json()) as Record<string, unknown>;
  }

  /** Calls the content API like the admin UI will (same origin, JSON). */
  async api(method: string, path: string, body?: unknown, origin = baseUrl) {
    const response = await this.request(`/api/admin/content/${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }
}

const codeFor = (uri: string) => totpFromUri(uri, Date.now() / 1000);
const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
const article = (title: string, text: string) => ({
  schemaVersion: 1,
  title,
  summary: 'תקציר לבדיקה',
  body: doc(text),
  categoryIds: [],
  seo: {},
});
const suffix = () =>
  crypto
    .randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10);

let editor: Client;

beforeAll(async () => {
  editor = new Client();
  const account = accounts.content;
  expect(
    await editor.auth('sign-in/email', { email: account.email, password: account.password }),
  ).toEqual({
    next: '/admin/2fa/setup',
  });
  const enable = await editor.auth('two-factor/enable', { password: account.password });
  const verify = await editor.auth('two-factor/verify-totp', {
    code: codeFor(String(enable.totpURI)),
  });
  expect(verify).toEqual({ next: '/admin' });
});

describe('content API access', () => {
  it('denies anonymous visitors', async () => {
    const result = await new Client().api('GET', 'documents');
    expect(result).toEqual({ status: 401, body: { error: 'session_expired' } });
  });

  it('refuses cross-origin writes even with a valid session', async () => {
    const result = await editor.api(
      'POST',
      'documents',
      { id: crypto.randomUUID(), type: 'article', locale: 'he', slug: `x-${suffix()}` },
      'https://evil.example',
    );
    expect(result).toEqual({ status: 403, body: { error: 'forbidden' } });
  });

  it('answers 404 for unknown content API paths', async () => {
    expect((await editor.api('GET', 'unknown')).status).toBe(404);
  });
});

describe('publishing without a build', () => {
  const slug = `runtime-${suffix()}`;
  const path = `/he/articles/${slug}`;
  let documentId = '';
  let heId = '';
  let heRevision = '';
  let enPath = '';

  const visit = async (target: string) => {
    const response = await new Client().request(encodeURI(target));
    return { response, html: await response.text() };
  };

  it('keeps drafts private: an unpublished page is a 404 that is never cached', async () => {
    const created = await editor.api('POST', 'documents', {
      id: crypto.randomUUID(),
      type: 'article',
      locale: 'he',
      slug,
    });
    expect(created.status).toBe(201);
    documentId = String(created.body.id);
    heId = String((created.body.locales as { id: string }[])[0]?.id);
    expect(
      (
        await editor.api('PUT', `locales/${heId}/draft`, {
          baseVersion: 0,
          saveId: crypto.randomUUID(),
          content: article('כותרת ראשונה', 'גוף ראשון'),
        })
      ).status,
    ).toBe(200);

    const { response, html } = await visit(path);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(html).not.toContain('כותרת ראשונה');
    expect(html).toContain('<meta name="robots" content="noindex">');
  });

  it('shows a published page on the very next request', async () => {
    const published = await editor.api('POST', `locales/${heId}/publish`, {
      expectedDraftVersion: 1,
    });
    expect(published.status).toBe(200);
    heRevision = String(published.body.revisionId);

    const { response, html } = await visit(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(html).toMatch(/<html[^>]*\blang="he"[^>]*\bdir="rtl"/);
    expect(html).toContain('<h1 class="text-3xl font-bold">כותרת ראשונה</h1>');
    expect(html).toContain('גוף ראשון');
    expect(html).toContain(`rel="canonical" href="https://orpadolev.com${encodeURI(path)}"`);
    expect(html).toContain(`hreflang="x-default" href="https://orpadolev.com${encodeURI(path)}"`);
    expect(html).not.toMatch(/rel="alternate" hreflang="en"/);
  });

  it('keeps showing the published revision while a newer draft is edited', async () => {
    await editor.api('PUT', `locales/${heId}/draft`, {
      baseVersion: 1,
      saveId: crypto.randomUUID(),
      content: article('כותרת שנייה', 'גוף שני'),
    });
    const before = await visit(path);
    expect(before.html).toContain('כותרת ראשונה');
    expect(before.html).not.toContain('כותרת שנייה');

    expect(
      (await editor.api('POST', `locales/${heId}/publish`, { expectedDraftVersion: 2 })).status,
    ).toBe(200);
    const after = await visit(path);
    expect(after.html).toContain('כותרת שנייה');
    expect(after.html).not.toContain('כותרת ראשונה');
  });

  it('locks the URL of a published locale', async () => {
    const result = await editor.api('PATCH', `locales/${heId}/route`, {
      slug: `moved-${suffix()}`,
      expectedRoutePath: path,
    });
    expect(result).toEqual({ status: 409, body: { error: 'route_locked' } });
  });

  it('publishes an approved English translation independently, with correct hreflang', async () => {
    const heState = await editor.api('GET', `locales/${heId}`);
    heRevision = String((heState.body.published as { revisionId: string }).revisionId);
    const enSlug = `runtime-en-${suffix()}`;
    const created = await editor.api('POST', `documents/${documentId}/locales`, {
      id: crypto.randomUUID(),
      locale: 'en',
      slug: enSlug,
      translation: { sourceLocale: 'he', mode: 'blank' },
    });
    expect(created.status).toBe(201);
    const enId = String(created.body.id);
    enPath = `/en/articles/${enSlug}`;
    await editor.api('PUT', `locales/${enId}/draft`, {
      baseVersion: 0,
      saveId: crypto.randomUUID(),
      content: article('English title', 'English body'),
    });
    expect(
      (await editor.api('POST', `locales/${enId}/publish`, { expectedDraftVersion: 1 })).body,
    ).toEqual({
      error: 'translation_review_required',
    });
    expect(
      (
        await editor.api('POST', `locales/${enId}/translation/approve`, {
          expectedDraftVersion: 1,
          sourceRevisionId: heRevision,
        })
      ).status,
    ).toBe(200);
    expect(
      (await editor.api('POST', `locales/${enId}/publish`, { expectedDraftVersion: 1 })).status,
    ).toBe(200);

    const en = await visit(enPath);
    expect(en.response.status).toBe(200);
    expect(en.html).toMatch(/<html[^>]*\blang="en"[^>]*\bdir="ltr"/);
    expect(en.html).toContain('English title');
    const he = await visit(path);
    expect(he.html).toContain(`hreflang="en" href="https://orpadolev.com${enPath}"`);
    expect(he.html).toMatch(new RegExp(`<a[^>]*href="${enPath}"[^>]*hreflang="en"`));
  });

  it('archiving removes the document from the site; unarchiving does not republish it', async () => {
    expect((await editor.api('POST', `documents/${documentId}/archive`, {})).status).toBe(200);
    expect((await visit(path)).response.status).toBe(404);
    expect((await visit(enPath)).response.status).toBe(404);
    expect((await editor.api('POST', `documents/${documentId}/unarchive`, {})).status).toBe(200);
    expect((await visit(path)).response.status).toBe(404);

    const state = await editor.api('GET', `locales/${heId}`);
    const republished = await editor.api('POST', `locales/${heId}/publish`, {
      expectedDraftVersion: state.body.draftVersion,
    });
    expect(republished.status).toBe(200);
    expect((await visit(path)).response.status).toBe(200);
    expect((await visit(enPath)).response.status).toBe(404);
  });
});

describe('public URLs', () => {
  it('serves Hebrew slugs', async () => {
    const slug = `דיני-משפחה-${suffix()}`;
    const created = await editor.api('POST', 'documents', {
      id: crypto.randomUUID(),
      type: 'practice_area',
      locale: 'he',
      slug,
    });
    const id = String((created.body.locales as { id: string }[])[0]?.id);
    await editor.api('PUT', `locales/${id}/draft`, {
      baseVersion: 0,
      saveId: crypto.randomUUID(),
      content: {
        schemaVersion: 1,
        title: 'דיני משפחה',
        summary: 'תקציר',
        body: doc('תוכן'),
        seo: {},
      },
    });
    expect(
      (await editor.api('POST', `locales/${id}/publish`, { expectedDraftVersion: 1 })).status,
    ).toBe(200);
    const response = await new Client().request(encodeURI(`/he/practice-areas/${slug}`));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('דיני משפחה');
  });

  it('redirects trailing slashes and rejects non-locale paths', async () => {
    const slash = await new Client().request('/he/articles/anything/');
    expect(slash.status).toBe(301);
    expect(slash.headers.get('location')).toBe('/he/articles/anything');
    for (const target of ['/fr/x', '/api/unknown', '/admin/unknown', '/he/no-such-page']) {
      expect((await new Client().request(target)).status, target).toBe(404);
    }
  });

  it('keeps the static pages and assets on their existing cache policy', async () => {
    const home = await new Client().request('/he');
    expect(home.status).toBe(200);
    expect(home.headers.get('cache-control')).not.toBe('no-store');
    const asset = /(?:src|href)="(\/_astro\/[^"]+)"/.exec(await home.text())?.[1];
    expect(asset).toBeTruthy();
    const assetResponse = await new Client().request(asset ?? '');
    expect(assetResponse.status).toBe(200);
    expect(assetResponse.headers.get('cache-control')).toMatch(/immutable/);
  });
});
