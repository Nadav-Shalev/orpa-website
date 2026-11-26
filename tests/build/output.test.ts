import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { locales } from '../../src/i18n/config';

// Checks the real production output. Run `npm run build` first (`npm run verify` does both in
// order). With the Cloudflare adapter, static files live in dist/client/ and the Worker in
// dist/server/.
const dist = new URL('../../dist/', import.meta.url);
const client = new URL('client/', dist);
const read = (file: string, base = client) => readFileSync(new URL(file, base), 'utf8');

describe('production build output', () => {
  it('exists', () => {
    expect(existsSync(client), 'dist/client/ is missing — run `npm run build` first').toBe(true);
  });

  it.each([
    ['he.html', 'he', 'rtl'],
    ['he/about.html', 'he', 'rtl'],
    ['en.html', 'en', 'ltr'],
    ['en/about.html', 'en', 'ltr'],
  ])('%s has lang="%s" dir="%s"', (file, lang, dir) => {
    const html = read(file);
    expect(html).toMatch(new RegExp(`<html[^>]*\\blang="${lang}"`));
    expect(html).toMatch(new RegExp(`<html[^>]*\\bdir="${dir}"`));
  });

  it.each([
    ['he.html', '/en'],
    ['en.html', '/he'],
    ['he/about.html', '/en/about'],
    ['en/about.html', '/he/about'],
  ])('%s links to its counterpart %s', (file, counterpart) => {
    expect(read(file)).toContain(`href="${counterpart}"`);
  });

  it('uses absolute canonical and hreflang URLs on orpadolev.com', () => {
    const html = read('en/about.html');
    expect(html).toContain('rel="canonical" href="https://orpadolev.com/en/about"');
    expect(html).toContain('hreflang="x-default" href="https://orpadolev.com/he/about"');
  });

  it('includes the hydration script for the React island on home pages', () => {
    expect(read('he.html')).toContain('<astro-island');
    expect(read('en.html')).toContain('<astro-island');
  });
});

describe('redirects (dist/client/_redirects)', () => {
  // Cloudflare format: "<source> <destination> <status>", columns separated by whitespace.
  const rules = read('_redirects')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/));

  it('sends the root to the Hebrew home with a temporary 302 (owner decision)', () => {
    expect(rules).toContainEqual(['/', '/he', '302']);
    // The ORPA-001 meta-refresh page is gone; the redirect is a real HTTP response now.
    expect(existsSync(new URL('index.html', client))).toBe(false);
  });

  it.each(locales)('sends trailing-slash /%s URLs to the canonical URL with a 301', (locale) => {
    expect(rules).toContainEqual([`/${locale}/`, `/${locale}`, '301']);
    expect(rules).toContainEqual([`/${locale}/:p1/`, `/${locale}/:p1`, '301']);
  });

  it('never adds a redirect for /api or a generic catch-all rule', () => {
    const sources = rules.map(([source]) => source ?? '');
    expect(sources.some((source) => source.startsWith('/api'))).toBe(false);
    expect(sources.some((source) => source.startsWith('/:') || source.startsWith('/*'))).toBe(
      false,
    );
  });
});

describe('generated Worker configuration (dist/server/wrangler.json)', () => {
  const config = JSON.parse(read('server/wrangler.json', dist)) as Record<string, unknown>;

  it('binds the D1 database as DB', () => {
    expect(config.d1_databases).toEqual([expect.objectContaining({ binding: 'DB' })]);
  });

  it('has no bindings that a future deploy would auto-provision unexpectedly', () => {
    expect(config.kv_namespaces ?? []).toEqual([]);
    expect(config.images).toBeUndefined();
  });

  it('contains no real database ID', () => {
    const [database] = config.d1_databases as Record<string, unknown>[];
    expect(database?.database_id).toBeUndefined();
  });
});
