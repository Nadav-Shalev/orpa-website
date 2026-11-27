/**
 * Public URL rules for CMS content (shared by server and browser code).
 *
 * A route path is the full canonical path including the locale prefix, without a trailing slash
 * (`/he`, `/he/about`, `/en/articles/example`). The API accepts a slug and the server builds the
 * path from the document type, so editors can never create arbitrary paths:
 *
 * - page: `/<locale>` (home, empty slug) or `/<locale>/<slug>`
 * - article: `/<locale>/articles/<slug>`
 * - practice area: `/<locale>/practice-areas/<slug>`
 *
 * Slugs use lowercase ASCII letters, digits, and Hebrew letters separated by single hyphens
 * (owner decision, ORPA-004), in Unicode NFC.
 */
import { locales, type Locale } from '@/i18n/config';

import type { DocumentType } from './document-types';

export const MAX_SLUG_LENGTH = 80;

/** Path segments after the locale. Matches the trailing-slash redirect depth (astro.config.ts). */
export const MAX_ROUTE_DEPTH = 3;

/** ASCII section segments for typed content (same in every locale). */
export const typeRouteSegments = {
  article: 'articles',
  practice_area: 'practice-areas',
} as const satisfies Record<Exclude<DocumentType, 'page'>, string>;

const slugPattern = /^[a-z0-9א-ת]+(?:-[a-z0-9א-ת]+)*$/u;

/** Page slugs that would collide with the typed sections. */
const reservedPageSlugs: ReadonlySet<string> = new Set(Object.values(typeRouteSegments));

/**
 * Paths served by prerendered pages (ORPA-001 placeholders). CMS routes may not use them while
 * the static pages exist; tests/build checks that this list equals the prerendered pages. The
 * ORPA-005 cutover plan (docs/ORPA-004_PLAN.md §3) removes entries as pages move to the CMS.
 */
export const reservedRoutePaths: readonly string[] = locales.flatMap((locale) => [
  `/${locale}`,
  `/${locale}/about`,
]);

function isLocaleValue(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}

export function normalizeSlug(slug: string): string {
  return slug.normalize('NFC');
}

export function isValidSlug(slug: string): boolean {
  return (
    slug.length >= 1 &&
    slug.length <= MAX_SLUG_LENGTH &&
    slug === slug.normalize('NFC') &&
    slugPattern.test(slug)
  );
}

/** The canonical route path for a slug, or `null` when the slug is not allowed for the type. */
export function buildRoutePath(type: DocumentType, locale: Locale, slug: string): string | null {
  const normalized = normalizeSlug(slug);
  if (type === 'page') {
    if (normalized === '') return `/${locale}`;
    if (!isValidSlug(normalized) || reservedPageSlugs.has(normalized)) return null;
    return `/${locale}/${normalized}`;
  }
  if (!isValidSlug(normalized)) return null;
  return `/${locale}/${typeRouteSegments[type]}/${normalized}`;
}

/** The slug part of a route path built by `buildRoutePath` (empty for a home page). */
export function slugOf(routePath: string): string {
  const segments = routePath.split('/');
  return segments.length > 2 ? (segments[segments.length - 1] ?? '') : '';
}

/**
 * Whether a path has the shape of a CMS route: a locale, then at most `MAX_ROUTE_DEPTH`
 * slug-shaped segments. Used to reject requests before any database access.
 */
export function isValidRoutePath(path: string): boolean {
  const [empty, locale, ...segments] = path.split('/');
  return (
    empty === '' &&
    isLocaleValue(locale) &&
    segments.length <= MAX_ROUTE_DEPTH &&
    segments.every(isValidSlug)
  );
}

/**
 * Route path for the public catch-all route's params (`/[locale]/[...slug]`). Astro passes the
 * rest parameter decoded. Returns `null` for anything that cannot be a CMS route.
 */
export function routePathFromParams(locale: unknown, slug: unknown): string | null {
  if (!isLocaleValue(locale)) return null;
  if (slug !== undefined && typeof slug !== 'string') return null;
  const path = slug ? `/${locale}/${slug.normalize('NFC')}` : `/${locale}`;
  return isValidRoutePath(path) ? path : null;
}

export function isReservedRoutePath(path: string): boolean {
  return reservedRoutePaths.includes(path);
}
