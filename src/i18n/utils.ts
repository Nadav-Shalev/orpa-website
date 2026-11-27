import { defaultLocale, localeMeta, locales, type Locale, type TextDirection } from './config';
import { ui, type UiKey } from './ui';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}

export function getDir(locale: Locale): TextDirection {
  return localeMeta[locale].dir;
}

/** Returns a `t(key)` function bound to one locale. */
export function getTranslator(locale: Locale): (key: UiKey) => string {
  return (key) => ui[locale][key];
}

export type AdminUiKey = Extract<UiKey, `admin.${string}`>;
export type AdminLabels = Readonly<Record<AdminUiKey, string>>;

/** All `admin.*` strings of a locale, passed to the admin React islands as a prop. */
export function getAdminLabels(locale: Locale): AdminLabels {
  return Object.fromEntries(
    Object.entries(ui[locale]).filter(([key]) => key.startsWith('admin.')),
  ) as AdminLabels;
}

/**
 * Normalizes a locale-independent path: leading slash, no trailing slash, `/` for the home page.
 * `about`, `/about/` and `/about` all become `/about`.
 */
export function normalizePath(path: string): string {
  const trimmed = path.replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}` : '/';
}

/** `localizePath('he', '/about')` → `/he/about`; `localizePath('en')` → `/en`. */
export function localizePath(locale: Locale, path = '/'): string {
  const normalized = normalizePath(path);
  return normalized === '/' ? `/${locale}` : `/${locale}${normalized}`;
}

export interface AlternateLink {
  hreflang: Locale | 'x-default';
  href: string;
}

/** The same page in every locale, plus `x-default` pointing at the default locale. */
export function getAlternateLinks(path: string): AlternateLink[] {
  return [
    ...locales.map((locale) => ({ hreflang: locale, href: localizePath(locale, path) })),
    { hreflang: 'x-default', href: localizePath(defaultLocale, path) },
  ];
}

/**
 * Alternate links for a CMS page whose localized paths differ per locale (e.g. `/he/אודות` and
 * `/en/about`): only the locales that are actually published, plus `x-default` → the default
 * locale's path when it is published.
 */
export function getPublishedAlternateLinks(
  routes: Partial<Record<Locale, string>>,
): AlternateLink[] {
  const links: AlternateLink[] = locales.flatMap((locale) => {
    const href = routes[locale];
    return href ? [{ hreflang: locale, href }] : [];
  });
  const fallback = routes[defaultLocale];
  return fallback ? [...links, { hreflang: 'x-default', href: fallback }] : links;
}
