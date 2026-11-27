import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { locales } from '../../src/i18n/config';
import { reservedRoutePaths } from '../../src/lib/content/routes';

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

  it('declares the authentication secrets without any values', () => {
    expect(config.secrets).toEqual({ required: ['BETTER_AUTH_SECRET', 'BETTER_AUTH_URL'] });
    expect(JSON.stringify(config.vars ?? {})).not.toMatch(/BETTER_AUTH/);
    expect(config.compatibility_flags).toContain('nodejs_compat_do_not_populate_process_env');
  });
});

describe('authentication data stays out of public assets (dist/client)', () => {
  const clientDir = fileURLToPath(client);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(clientDir);
  const names = files.map((file) => file.slice(clientDir.length).replace(/\\/g, '/'));

  it('has no prerendered admin pages (they render on demand behind the middleware)', () => {
    expect(names.filter((name) => /(^|\/)admin/.test(name))).toEqual([]);
  });

  it('contains no environment files or local databases', () => {
    expect(names.filter((name) => /\.dev\.vars|\.env|\.sqlite|wrangler\.json/.test(name))).toEqual(
      [],
    );
    const ignored = read('.assetsignore').split(/\r?\n/);
    expect(ignored).toContain('.dev.vars');
    expect(ignored).toContain('wrangler.json');
  });

  it('ships no server-side authentication code or secret names to the browser', () => {
    const scripts = files.filter((file) => /\.(m?js)$/.test(file));
    expect(scripts.length).toBeGreaterThan(0);
    for (const file of scripts) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/BETTER_AUTH_SECRET|better-auth|symmetricEncrypt|scrypt/);
      expect(source, file).not.toMatch(/auth_sessions|auth_two_factors|hashPassword/);
    }
  });
});

describe('content engine output (ORPA-004)', () => {
  const clientDir = fileURLToPath(client);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(clientDir);
  const names = files.map((file) => file.slice(clientDir.length).replace(/\\/g, '/'));

  it('prerenders exactly the routes reserved for static pages; CMS pages render on demand', () => {
    const pages = names
      .filter((name) => name.endsWith('.html'))
      .map((name) => `/${name.replace(/^\//, '').replace(/\.html$/, '')}`);
    expect(pages.sort()).toEqual([...reservedRoutePaths].sort());
  });

  it('ships no content-engine server code to the browser', () => {
    for (const file of files.filter((name) => /\.(m?js)$/.test(name))) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(
        /content_revisions|draft_json|handleContentRequest|getPublishedByRoute/,
      );
    }
  });
});
