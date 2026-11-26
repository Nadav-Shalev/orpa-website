import { describe, expect, inject, it } from 'vitest';

// Real HTTP responses from `astro preview`: the built Worker on workerd behind Cloudflare's asset
// handling (html_handling, _redirects, _headers) — the same layers production uses.
const baseUrl = inject('baseUrl');

const request = (path: string, init?: RequestInit) =>
  fetch(new URL(path, baseUrl), { redirect: 'manual', ...init });

/** Path + query of a response's Location header (absolute or relative). */
const location = (response: Response) => {
  const url = new URL(response.headers.get('location') ?? '', baseUrl);
  return url.pathname + url.search;
};

describe('public pages (prerendered, served as static assets)', () => {
  it.each([
    ['/he', 'he', 'rtl', '/en'],
    ['/en', 'en', 'ltr', '/he'],
    ['/he/about', 'he', 'rtl', '/en/about'],
    ['/en/about', 'en', 'ltr', '/he/about'],
  ])('%s → 200, lang="%s" dir="%s", language switcher to %s', async (path, lang, dir, other) => {
    const response = await request(path);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toMatch(new RegExp(`<html[^>]*\\blang="${lang}"`));
    expect(html).toMatch(new RegExp(`<html[^>]*\\bdir="${dir}"`));
    expect(html).toMatch(new RegExp(`<a[^>]*href="${other}"[^>]*hreflang=`));
  });

  it('answers 404 for an unknown path', async () => {
    expect((await request('/does-not-exist')).status).toBe(404);
  });
});

describe('URL normalization', () => {
  it('redirects / to the Hebrew home with a temporary 302', async () => {
    const response = await request('/');
    expect(response.status).toBe(302);
    expect(location(response)).toBe('/he');
  });

  it.each([
    ['/he/', '/he'],
    ['/en/', '/en'],
    ['/he/about/', '/he/about'],
    ['/en/about/', '/en/about'],
    ['/he/?ref=test', '/he?ref=test'],
  ])('redirects %s permanently (301) to %s', async (path, target) => {
    const response = await request(path);
    expect(response.status).toBe(301);
    expect(location(response)).toBe(target);
  });
});

describe('GET /api/health (Worker + local D1)', () => {
  it('answers 200 with an uncacheable JSON body', async () => {
    const response = await request('/api/health');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok', database: 'ok' });
  });

  it('is read-only: other methods are not handled', async () => {
    expect([404, 405]).toContain((await request('/api/health', { method: 'POST' })).status);
  });

  // No _redirects rule covers /api. A slash variant reaches the Worker, where Astro core applies
  // `trailingSlash: 'never'`: 301 for GET, 308 for other methods (keeps method and body).
  it('normalizes API trailing slashes in Astro core, never with a 301 for non-GET methods', async () => {
    const post = await request('/api/health/', { method: 'POST' });
    expect(post.status).toBe(308);
    expect(location(post)).toBe('/api/health');

    const get = await request('/api/health/');
    expect(get.status).toBe(301);
    expect(location(get)).toBe('/api/health');
  });
});
