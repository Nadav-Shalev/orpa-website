/**
 * The content API (`/api/admin/content/*`), called by src/pages/api/admin/content/[...path].ts.
 * Server-only.
 *
 * The middleware guard has already required a fully authenticated session (password + second
 * factor, role from D1) and a same-origin request for every state-changing method. Here every
 * request must match an entry of `contentRoutes` (deny by default: unknown path → 404, wrong
 * method → 405), pass `authorize()` for the entry's permission, pass the per-user write limit,
 * and send a body that matches the entry's schema exactly.
 */
import type { z } from 'astro/zod';

import {
  CONTENT_API_BASE,
  approveTranslationRequest,
  changeRouteRequest,
  checkpointRequest,
  createCategoryRequest,
  createDocumentRequest,
  createLocaleRequest,
  emptyRequest,
  publishRequest,
  restoreRequest,
  saveDraftRequest,
  unpublishRequest,
  updateCategoryRequest,
} from '@/lib/content/api';
import { contentIdPattern } from '@/lib/content/rich-text';
import { authorize } from '@/server/auth/access';
import { AuthConfigurationError, readAuthConfig } from '@/server/auth/config';
import { hitAll, type RateLimitRule } from '@/server/auth/limiter';
import type { Permission } from '@/server/auth/roles';
import type { AuthState } from '@/server/auth/session';
import { DatabaseUnavailableError, getDatabase } from '@/server/db/client';

import { createCategory, listCategories, setCategoryArchived, updateCategory } from './categories';
import {
  createDocument,
  createLocale,
  getDocument,
  getDraft,
  listDocuments,
  parseDocumentListQuery,
} from './documents';
import { saveDraft } from './drafts';
import { parseWith, readJsonBody, toResponse } from './http';
import {
  archiveDocument,
  changeRoute,
  publishLocale,
  unarchiveDocument,
  unpublishLocale,
} from './publishing';
import {
  createCheckpoint,
  getRevision,
  listRevisions,
  parseRevisionListQuery,
  restoreRevision,
} from './revisions';
import { approveTranslation, detachTranslation } from './translations';
import { fail, type ContentContext, type Result } from './result';

export type ContentMethod = 'GET' | 'POST' | 'PUT' | 'PATCH';

export interface RouteContext extends ContentContext {
  params: Readonly<Record<string, string>>;
  url: URL;
}

export interface ContentRoute {
  method: ContentMethod;
  /** Path below the API base; `:name` segments are ids (`^[A-Za-z0-9-]{1,64}$`). */
  pattern: string;
  permission: Permission;
  run: (ctx: RouteContext, body: unknown) => Promise<Result<unknown>>;
}

function get(
  pattern: string,
  permission: Permission,
  handle: (ctx: RouteContext) => Promise<Result<unknown>>,
): ContentRoute {
  return { method: 'GET', pattern, permission, run: (ctx) => handle(ctx) };
}

function write<T>(
  method: Exclude<ContentMethod, 'GET'>,
  pattern: string,
  permission: Permission,
  schema: z.ZodType<T>,
  handle: (ctx: RouteContext, body: T) => Promise<Result<unknown>>,
): ContentRoute {
  return {
    method,
    pattern,
    permission,
    run: async (ctx, raw) => {
      const body = parseWith(schema, raw);
      return body.ok ? handle(ctx, body.value) : body;
    },
  };
}

/** Per-user limit on state-changing content requests (generous: autosave stays unaffected). */
export const contentWriteLimit: RateLimitRule = {
  scope: 'content-write:user',
  windowSeconds: 15 * 60,
  max: 1200,
};

/** The allowlist. Each entry names the permission it requires (docs/ORPA-004_PLAN.md §9). */
export const contentRoutes: readonly ContentRoute[] = [
  get('documents', 'content.edit', async (ctx) => {
    const query = parseDocumentListQuery(ctx.url.searchParams);
    return query.ok ? listDocuments(ctx.db, query.value) : query;
  }),
  write('POST', 'documents', 'content.edit', createDocumentRequest, (ctx, body) =>
    createDocument(ctx, body),
  ),
  get('documents/:documentId', 'content.edit', (ctx) =>
    getDocument(ctx.db, ctx.params.documentId ?? ''),
  ),
  write('POST', 'documents/:documentId/locales', 'content.edit', createLocaleRequest, (ctx, body) =>
    createLocale(ctx, ctx.params.documentId ?? '', body),
  ),
  write('POST', 'documents/:documentId/archive', 'content.archive', emptyRequest, (ctx) =>
    archiveDocument(ctx, ctx.params.documentId ?? ''),
  ),
  write('POST', 'documents/:documentId/unarchive', 'content.archive', emptyRequest, (ctx) =>
    unarchiveDocument(ctx, ctx.params.documentId ?? ''),
  ),
  get('locales/:localeId', 'content.edit', (ctx) => getDraft(ctx.db, ctx.params.localeId ?? '')),
  write('PUT', 'locales/:localeId/draft', 'content.edit', saveDraftRequest, (ctx, body) =>
    saveDraft(ctx, ctx.params.localeId ?? '', body),
  ),
  write('PATCH', 'locales/:localeId/route', 'content.edit', changeRouteRequest, (ctx, body) =>
    changeRoute(ctx, ctx.params.localeId ?? '', body),
  ),
  write('POST', 'locales/:localeId/publish', 'content.publish', publishRequest, (ctx, body) =>
    publishLocale(ctx, ctx.params.localeId ?? '', body),
  ),
  write('POST', 'locales/:localeId/unpublish', 'content.publish', unpublishRequest, (ctx, body) =>
    unpublishLocale(ctx, ctx.params.localeId ?? '', body),
  ),
  write('POST', 'locales/:localeId/checkpoints', 'content.edit', checkpointRequest, (ctx, body) =>
    createCheckpoint(ctx, ctx.params.localeId ?? '', body),
  ),
  get('locales/:localeId/revisions', 'content.edit', async (ctx) => {
    const query = parseRevisionListQuery(ctx.url.searchParams);
    return query.ok ? listRevisions(ctx.db, ctx.params.localeId ?? '', query.value) : query;
  }),
  get('locales/:localeId/revisions/:revisionId', 'content.edit', (ctx) =>
    getRevision(ctx.db, ctx.params.localeId ?? '', ctx.params.revisionId ?? ''),
  ),
  write(
    'POST',
    'locales/:localeId/revisions/:revisionId/restore',
    'content.edit',
    restoreRequest,
    (ctx, body) =>
      restoreRevision(ctx, ctx.params.localeId ?? '', ctx.params.revisionId ?? '', body),
  ),
  write(
    'POST',
    'locales/:localeId/translation/approve',
    'translations.review',
    approveTranslationRequest,
    (ctx, body) => approveTranslation(ctx, ctx.params.localeId ?? '', body),
  ),
  write(
    'POST',
    'locales/:localeId/translation/detach',
    'translations.review',
    emptyRequest,
    (ctx) => detachTranslation(ctx, ctx.params.localeId ?? ''),
  ),
  get('categories', 'content.edit', (ctx) => listCategories(ctx.db)),
  write('POST', 'categories', 'content.publish', createCategoryRequest, (ctx, body) =>
    createCategory(ctx, body),
  ),
  write('PATCH', 'categories/:categoryId', 'content.publish', updateCategoryRequest, (ctx, body) =>
    updateCategory(ctx, ctx.params.categoryId ?? '', body),
  ),
  write('POST', 'categories/:categoryId/archive', 'content.publish', emptyRequest, (ctx) =>
    setCategoryArchived(ctx, ctx.params.categoryId ?? '', true),
  ),
  write('POST', 'categories/:categoryId/unarchive', 'content.publish', emptyRequest, (ctx) =>
    setCategoryArchived(ctx, ctx.params.categoryId ?? '', false),
  ),
];

type Match =
  | { type: 'route'; route: ContentRoute; params: Record<string, string> }
  | { type: 'method'; allowed: ContentMethod[] }
  | { type: 'none' };

/** Matches a request path against the allowlist (exact segments; ids by format). */
export function matchContentRoute(pathname: string, method: string): Match {
  const prefix = `${CONTENT_API_BASE}/`;
  if (!pathname.startsWith(prefix) || pathname.includes('%')) return { type: 'none' };
  const segments = pathname.slice(prefix.length).split('/');
  if (segments.some((segment) => segment === '')) return { type: 'none' };

  const allowed: ContentMethod[] = [];
  for (const route of contentRoutes) {
    const pattern = route.pattern.split('/');
    if (pattern.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const matches = pattern.every((part, index) => {
      const segment = segments[index] ?? '';
      if (!part.startsWith(':')) return part === segment;
      if (!contentIdPattern.test(segment)) return false;
      params[part.slice(1)] = segment;
      return true;
    });
    if (!matches) continue;
    if (route.method === method) return { type: 'route', route, params };
    allowed.push(route.method);
  }
  return allowed.length ? { type: 'method', allowed } : { type: 'none' };
}

export interface ContentRequestOptions {
  /** Injected clock (tests); defaults to the current time. */
  now?: Date;
}

/** Handles every request to `/api/admin/content/*`. */
export async function handleContentRequest(
  request: Request,
  auth: AuthState | undefined,
  env: unknown,
  options: ContentRequestOptions = {},
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const match = matchContentRoute(url.pathname, request.method);
    if (match.type === 'none') return toResponse(fail(404, 'not_found'));
    if (match.type === 'method') {
      return toResponse(fail(405, 'method_not_allowed'), { allow: match.allowed.join(', ') });
    }

    const decision = authorize(auth, match.route.permission);
    if (!decision.ok || auth?.kind !== 'authenticated') {
      const status = decision.ok ? 403 : decision.status;
      return toResponse(fail(status, status === 401 ? 'session_expired' : 'forbidden'));
    }

    const config = readAuthConfig(env);
    const db = getDatabase(env);

    let body: unknown;
    if (match.route.method !== 'GET') {
      const limit = await hitAll(db, config.secret, [
        { rule: contentWriteLimit, value: auth.user.id },
      ]);
      if (limit.limited) {
        return toResponse(fail(429, 'rate_limited'), {
          'retry-after': String(limit.retryAfterSeconds),
        });
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok) return toResponse(parsed);
      body = parsed.value;
    }

    const result = await match.route.run(
      { db, actorId: auth.user.id, now: options.now ?? new Date(), params: match.params, url },
      body,
    );
    return toResponse(result);
  } catch (error) {
    if (error instanceof AuthConfigurationError || error instanceof DatabaseUnavailableError) {
      console.error(`[content] unavailable: ${error.message}`);
      return toResponse(fail(503, 'unavailable'));
    }
    console.error(`[content] request failed: ${error instanceof Error ? error.name : 'unknown'}`);
    return toResponse(fail(500, 'server_error'));
  }
}
