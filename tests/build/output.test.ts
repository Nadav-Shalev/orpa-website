import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Checks the real production output in dist/. Run `npm run build` first (`npm run verify`
// does both in order).
const dist = new URL('../../dist/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, dist), 'utf8');

describe('production build output', () => {
  it('exists', () => {
    expect(existsSync(dist), 'dist/ is missing — run `npm run build` first').toBe(true);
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

  it('redirects the root to /he and offers both languages', () => {
    const html = read('index.html');
    expect(html).toMatch(/http-equiv="refresh" content="0; url=\/he"/);
    expect(html).toContain('href="/he"');
    expect(html).toContain('href="/en"');
    expect(html).toContain('<span lang="he" dir="rtl">ערפה דולב</span>');
    expect(html).toContain('<span lang="en" dir="ltr">Orpa Dolev</span>');
  });

  it('includes the hydration script for the React island on home pages', () => {
    expect(read('he.html')).toContain('<astro-island');
    expect(read('en.html')).toContain('<astro-island');
  });
});
