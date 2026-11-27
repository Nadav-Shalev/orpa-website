import { describe, expect, it } from 'vitest';

import { locales } from '@/i18n/config';
import { localizePath } from '@/i18n/utils';
import {
  buildRoutePath,
  isReservedRoutePath,
  isValidRoutePath,
  isValidSlug,
  reservedRoutePaths,
  routePathFromParams,
  slugOf,
} from '@/lib/content/routes';

describe('slugs', () => {
  it('accepts lowercase ASCII, digits, and Hebrew letters with single hyphens', () => {
    for (const slug of ['about', 'family-law', 'a1', 'דיני-משפחה', 'ירושה', 'law-2026', 'מאמר-1']) {
      expect(isValidSlug(slug)).toBe(true);
    }
  });

  it('rejects anything else', () => {
    for (const slug of [
      '',
      'About',
      '-about',
      'about-',
      'a--b',
      'a b',
      'a/b',
      'a_b',
      'a.b',
      'ä',
      'x'.repeat(81),
      'שָׁלוֹם',
    ]) {
      expect(isValidSlug(slug), slug).toBe(false);
    }
  });
});

describe('buildRoutePath', () => {
  it('builds page, article, and practice-area paths', () => {
    expect(buildRoutePath('page', 'he', '')).toBe('/he');
    expect(buildRoutePath('page', 'en', 'contact')).toBe('/en/contact');
    expect(buildRoutePath('article', 'he', 'מאמר')).toBe('/he/articles/מאמר');
    expect(buildRoutePath('practice_area', 'en', 'family-law')).toBe(
      '/en/practice-areas/family-law',
    );
  });

  it('normalizes to NFC', () => {
    const decomposed = 'é'; // not allowed anyway, but normalization must happen first
    expect(buildRoutePath('page', 'en', decomposed)).toBeNull();
    const hebrew = 'מאמר'.normalize('NFD');
    expect(buildRoutePath('article', 'he', hebrew)).toBe('/he/articles/מאמר');
  });

  it('rejects invalid slugs, empty typed slugs, and page slugs that collide with sections', () => {
    expect(buildRoutePath('page', 'he', 'articles')).toBeNull();
    expect(buildRoutePath('page', 'he', 'practice-areas')).toBeNull();
    expect(buildRoutePath('article', 'he', '')).toBeNull();
    expect(buildRoutePath('page', 'he', 'Bad Slug')).toBeNull();
  });

  it('always produces paths that satisfy the stored-route rules', () => {
    for (const locale of locales) {
      expect(isValidRoutePath(buildRoutePath('page', locale, 'x') as string)).toBe(true);
      expect(isValidRoutePath(buildRoutePath('article', locale, 'x') as string)).toBe(true);
    }
  });

  it('round-trips slugs', () => {
    expect(slugOf('/he')).toBe('');
    expect(slugOf('/he/about')).toBe('about');
    expect(slugOf('/en/articles/example')).toBe('example');
  });
});

describe('isValidRoutePath / routePathFromParams', () => {
  it('accepts locale-prefixed paths up to three segments deep', () => {
    for (const path of [
      '/he',
      '/en/about',
      '/he/articles/x',
      '/he/a/b/c',
      localizePath('en', '/x'),
    ]) {
      expect(isValidRoutePath(path), path).toBe(true);
    }
  });

  it('rejects other shapes', () => {
    for (const path of [
      '/',
      '',
      'he',
      '/hello',
      '/fr/x',
      '/HE/x',
      '/he/',
      '/he//x',
      '/he/a/b/c/d',
      '/api/x',
      '/admin/x',
      '/he/a?b',
      '/he/A',
    ]) {
      expect(isValidRoutePath(path), path).toBe(false);
    }
  });

  it('maps catch-all params to a route path, or null before any lookup', () => {
    expect(routePathFromParams('he', undefined)).toBe('/he');
    expect(routePathFromParams('he', 'articles/מאמר')).toBe('/he/articles/מאמר');
    expect(routePathFromParams('fr', 'x')).toBeNull();
    expect(routePathFromParams('api', 'unknown')).toBeNull();
    expect(routePathFromParams('he', 'a/b/c/d')).toBeNull();
    expect(routePathFromParams('he', ['x'])).toBeNull();
  });
});

describe('reserved routes', () => {
  it('covers the prerendered placeholder pages of every locale', () => {
    expect([...reservedRoutePaths].sort()).toEqual(['/en', '/en/about', '/he', '/he/about']);
    expect(isReservedRoutePath('/he/about')).toBe(true);
    expect(isReservedRoutePath('/he/contact')).toBe(false);
  });
});
