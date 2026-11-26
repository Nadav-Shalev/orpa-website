import { describe, expect, it } from 'vitest';

import { locales } from '@/i18n/config';
import { trailingSlashRedirectRules } from '@/integrations/trailing-slash-redirects';

describe('trailingSlashRedirectRules', () => {
  const rules = trailingSlashRedirectRules(locales);

  it('redirects each locale home with a trailing slash permanently', () => {
    expect(rules).toContain('/he/ /he 301');
    expect(rules).toContain('/en/ /en 301');
  });

  it('covers nested public paths up to three segments after the locale', () => {
    expect(rules).toContain('/he/:p1/ /he/:p1 301');
    expect(rules).toContain('/en/:p1/:p2/ /en/:p1/:p2 301');
    expect(rules).toContain('/he/:p1/:p2/:p3/ /he/:p1/:p2/:p3 301');
    expect(rules).toHaveLength(locales.length * 4);
  });

  it('only matches locale-prefixed paths — never /api or a generic catch-all', () => {
    for (const rule of rules) {
      const source = rule.split(' ')[0];
      expect(locales.some((locale) => source?.startsWith(`/${locale}/`))).toBe(true);
    }
    expect(rules.some((rule) => rule.startsWith('/api') || rule.startsWith('/:'))).toBe(false);
  });

  it('lists static rules before placeholder rules', () => {
    const firstPlaceholder = rules.findIndex((rule) => rule.includes(':'));
    expect(rules.slice(0, firstPlaceholder)).toEqual(['/he/ /he 301', '/en/ /en 301']);
  });
});
