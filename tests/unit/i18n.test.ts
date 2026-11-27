import { describe, expect, it } from 'vitest';

import { defaultLocale, localeMeta, locales } from '@/i18n/config';
import { ui } from '@/i18n/ui';
import {
  getAlternateLinks,
  getDir,
  getPublishedAlternateLinks,
  getTranslator,
  isLocale,
  localizePath,
  normalizePath,
} from '@/i18n/utils';

describe('locale config', () => {
  it('supports Hebrew (default) and English', () => {
    expect(locales).toEqual(['he', 'en']);
    expect(defaultLocale).toBe('he');
  });

  it('defines metadata for every locale', () => {
    expect(Object.keys(localeMeta).sort()).toEqual([...locales].sort());
  });
});

describe('isLocale', () => {
  it.each(['he', 'en'])('accepts %s', (value) => {
    expect(isLocale(value)).toBe(true);
  });

  it.each(['fr', 'HE', '', undefined, null, 42])('rejects %s', (value) => {
    expect(isLocale(value)).toBe(false);
  });
});

describe('getDir', () => {
  it('maps Hebrew to rtl and English to ltr', () => {
    expect(getDir('he')).toBe('rtl');
    expect(getDir('en')).toBe('ltr');
  });
});

describe('normalizePath / localizePath', () => {
  it.each([
    ['', '/'],
    ['/', '/'],
    ['about', '/about'],
    ['/about/', '/about'],
    ['//blog/post//', '/blog/post'],
  ])('normalizePath(%j) → %j', (input, expected) => {
    expect(normalizePath(input)).toBe(expected);
  });

  it('builds locale-prefixed URLs without trailing slashes', () => {
    expect(localizePath('he')).toBe('/he');
    expect(localizePath('en', '/')).toBe('/en');
    expect(localizePath('he', '/about')).toBe('/he/about');
    expect(localizePath('en', 'about/')).toBe('/en/about');
  });
});

describe('getAlternateLinks', () => {
  it('lists every locale plus x-default pointing at Hebrew', () => {
    expect(getAlternateLinks('/about')).toEqual([
      { hreflang: 'he', href: '/he/about' },
      { hreflang: 'en', href: '/en/about' },
      { hreflang: 'x-default', href: '/he/about' },
    ]);
  });
});

describe('UI dictionaries', () => {
  it('have identical keys in every locale', () => {
    const heKeys = Object.keys(ui.he).sort();
    for (const locale of locales) {
      expect(Object.keys(ui[locale]).sort()).toEqual(heKeys);
    }
  });

  it('have no empty strings', () => {
    for (const locale of locales) {
      for (const [key, value] of Object.entries(ui[locale])) {
        expect(value.trim(), `${locale}:${key}`).not.toBe('');
      }
    }
  });

  it('use the confirmed brand names', () => {
    expect(getTranslator('he')('site.name')).toBe('ערפה דולב');
    expect(getTranslator('en')('site.name')).toBe('Orpa Dolev');
  });
});

describe('getPublishedAlternateLinks (CMS pages, ORPA-004)', () => {
  it('lists only published locales and x-default for the default locale', () => {
    expect(getPublishedAlternateLinks({ he: '/he/אודות', en: '/en/about' })).toEqual([
      { hreflang: 'he', href: '/he/אודות' },
      { hreflang: 'en', href: '/en/about' },
      { hreflang: 'x-default', href: '/he/אודות' },
    ]);
    expect(getPublishedAlternateLinks({ en: '/en/x' })).toEqual([
      { hreflang: 'en', href: '/en/x' },
    ]);
    expect(getPublishedAlternateLinks({})).toEqual([]);
  });
});
