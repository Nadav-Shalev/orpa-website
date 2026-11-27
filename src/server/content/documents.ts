/**
 * Documents and their locales: create, list, read. Server-only.
 *
 * Creation is idempotent by client-generated id. Every write is one `db.batch()`; statements that
 * depend on a newly inserted row are conditioned on that row's fresh id, so nothing is recorded
 * unless the insert happened.
 */
import type { Locale } from '@/i18n/config';
import type {
  CreateDocumentRequest,
  CreateLocaleRequest,
  DocumentDetail,
  DocumentSummary,
  DraftResponse,
} from '@/lib/content/api';
import { isDocumentType, type DocumentType } from '@/lib/content/document-types';
import { buildRoutePath, isReservedRoutePath } from '@/lib/content/routes';
import { canonicalJson } from '@/lib/content/canonical-json';
import { emptyContent, parseStoredContent } from '@/lib/content/schema';
import { queryAll, queryFirst } from '@/server/db/query';
import { locales } from '@/i18n/config';

import { auditStatement } from './audit';
import {
  readLocale,
  readLocalesOf,
  actorRef,
  toDraftResponse,
  toLocaleSummary,
  type LocaleStateRow,
} from './locales';
import {
  archived,
  fail,
  notFound,
  ok,
  uniqueViolation,
  type ContentContext,
  type Result,
} from './result';

interface DocumentRowLite {
  id: string;
  type: DocumentType;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

function summarize(document: DocumentRowLite, rows: readonly LocaleStateRow[]): DocumentSummary {
  return {
    id: document.id,
    type: document.type,
    createdAt: document.created_at,
    updatedAt: document.updated_at,
    archivedAt: document.archived_at,
    locales: rows.filter((row) => row.document_id === document.id).map(toLocaleSummary),
  };
}

export async function getDocument(
  db: D1Database,
  documentId: string,
): Promise<Result<DocumentDetail>> {
  const document = await queryFirst<DocumentRowLite>(
    db,
    'SELECT id, type, created_at, updated_at, archived_at FROM documents WHERE id = ?',
    [documentId],
  );
  if (!document) return notFound();
  const rows = await readLocalesOf(db, [documentId]);
  const archive = await queryFirst<{
    occurred_at: string;
    actor_id: string | null;
    metadata_json: string;
    actor_name: string | null;
  }>(
    db,
    `SELECT a.occurred_at, a.actor_id, a.metadata_json, u.name AS actor_name
       FROM audit_events AS a LEFT JOIN users AS u ON u.id = a.actor_id
      WHERE a.entity_type = 'document' AND a.entity_id = ? AND a.action = 'document.archive'
      ORDER BY a.occurred_at DESC LIMIT 1`,
    [documentId],
  );
  let lastArchive: DocumentDetail['lastArchive'] = null;
  if (archive) {
    const metadata = JSON.parse(archive.metadata_json) as { liveRevisions?: unknown };
    const live: Partial<Record<Locale, string>> = {};
    if (typeof metadata.liveRevisions === 'object' && metadata.liveRevisions !== null) {
      for (const [locale, revisionId] of Object.entries(metadata.liveRevisions)) {
        if ((locales as readonly string[]).includes(locale) && typeof revisionId === 'string') {
          live[locale as Locale] = revisionId;
        }
      }
    }
    lastArchive = {
      archivedAt: archive.occurred_at,
      archivedBy: actorRef(archive.actor_id, archive.actor_name),
      liveRevisions: live,
    };
  }
  return ok({ ...summarize(document, rows), lastArchive });
}

export async function getDraft(db: D1Database, localeId: string): Promise<Result<DraftResponse>> {
  const row = await readLocale(db, localeId);
  return row ? ok(toDraftResponse(row)) : notFound();
}

export async function createDocument(
  ctx: ContentContext,
  input: CreateDocumentRequest,
): Promise<Result<DocumentDetail>> {
  const { db } = ctx;
  const routePath = buildRoutePath(input.type, input.locale, input.slug);
  if (!routePath) return fail(422, 'invalid_route');
  if (isReservedRoutePath(routePath)) return fail(409, 'route_reserved');

  // A retry of an earlier create (same client id) returns that document.
  const replay = async (): Promise<Result<DocumentDetail>> => {
    const existing = await getDocument(db, input.id);
    if (!existing.ok) return existing;
    const same =
      existing.value.type === input.type &&
      existing.value.locales.some(
        (locale) => locale.locale === input.locale && locale.routePath === routePath,
      );
    return same ? ok(existing.value) : fail(422, 'idempotency_key_reused');
  };
  if (await queryFirst(db, 'SELECT 1 FROM documents WHERE id = ?', [input.id])) return replay();

  const now = ctx.now.toISOString();
  try {
    await db.batch([
      db
        .prepare('INSERT INTO documents (id, type, created_at, updated_at) VALUES (?, ?, ?, ?)')
        .bind(input.id, input.type, now, now),
      db
        .prepare(
          `INSERT INTO document_locales
             (id, document_id, locale, route_path, draft_json, draft_version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          input.id,
          input.locale,
          routePath,
          canonicalJson(emptyContent(input.type)),
          now,
          now,
        ),
      auditStatement(db, {
        action: 'document.create',
        entityType: 'document',
        entityId: input.id,
        actorId: ctx.actorId,
        now: ctx.now,
        metadata: { type: input.type, locale: input.locale, routePath },
      }),
    ]);
  } catch (error) {
    const unique = uniqueViolation(error);
    if (unique === 'document_locales.route_path') return fail(409, 'route_taken');
    if (unique === 'documents.id') return replay();
    throw error;
  }
  const created = await getDocument(db, input.id);
  return created.ok ? ok(created.value, 201) : created;
}

export async function createLocale(
  ctx: ContentContext,
  documentId: string,
  input: CreateLocaleRequest,
): Promise<Result<DraftResponse>> {
  const { db } = ctx;
  const document = await queryFirst<{ type: DocumentType; archived_at: string | null }>(
    db,
    'SELECT type, archived_at FROM documents WHERE id = ?',
    [documentId],
  );
  if (!document) return notFound();
  const routePath = buildRoutePath(document.type, input.locale, input.slug);
  if (!routePath) return fail(422, 'invalid_route');
  if (isReservedRoutePath(routePath)) return fail(409, 'route_reserved');

  const replay = async (): Promise<Result<DraftResponse>> => {
    const existing = await readLocale(db, input.id);
    if (!existing) return fail(422, 'idempotency_key_reused');
    const same =
      existing.document_id === documentId &&
      existing.locale === input.locale &&
      existing.route_path === routePath;
    return same ? ok(toDraftResponse(existing)) : fail(422, 'idempotency_key_reused');
  };
  if (await queryFirst(db, 'SELECT 1 FROM document_locales WHERE id = ?', [input.id])) {
    return replay();
  }
  if (document.archived_at) return archived();

  let draftJson = canonicalJson(emptyContent(document.type));
  let source: { id: string; published_revision_id: string; snapshot_json: string } | null = null;
  if (input.translation) {
    if (input.translation.sourceLocale === input.locale) return fail(400, 'invalid_request');
    source = await queryFirst(
      db,
      `SELECT s.id, s.published_revision_id, r.snapshot_json
         FROM document_locales AS s
         JOIN content_revisions AS r ON r.id = s.published_revision_id
        WHERE s.document_id = ? AND s.locale = ?`,
      [documentId, input.translation.sourceLocale],
    );
    if (!source) return fail(409, 'source_not_published');
    if (input.translation.mode === 'copy') {
      const copied = parseStoredContent(document.type, source.snapshot_json);
      if (!copied) return fail(500, 'server_error');
      draftJson = copied.json;
    }
  }

  const now = ctx.now.toISOString();
  const exists = 'EXISTS (SELECT 1 FROM document_locales WHERE id = ?)';
  let results: D1Result[];
  try {
    results = await db.batch([
      db
        .prepare(
          `INSERT INTO document_locales
             (id, document_id, locale, route_path, draft_json, draft_version, translation_status,
              translation_source_locale_id, translation_source_revision_id, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?
            WHERE (SELECT archived_at FROM documents WHERE id = ?) IS NULL
              AND (? IS NULL OR (SELECT published_revision_id FROM document_locales WHERE id = ?) = ?)`,
        )
        .bind(
          input.id,
          documentId,
          input.locale,
          routePath,
          draftJson,
          source ? 'ai_draft' : 'original',
          source?.id ?? null,
          source?.published_revision_id ?? null,
          now,
          now,
          documentId,
          source?.id ?? null,
          source?.id ?? null,
          source?.published_revision_id ?? null,
        ),
      db
        .prepare(`UPDATE documents SET updated_at = ? WHERE id = ? AND ${exists}`)
        .bind(now, documentId, input.id),
      auditStatement(
        db,
        {
          action: 'document_locale.create',
          entityType: 'document_locale',
          entityId: input.id,
          actorId: ctx.actorId,
          now: ctx.now,
          metadata: {
            documentId,
            locale: input.locale,
            routePath,
            translationOf: source ? (input.translation?.sourceLocale ?? null) : null,
            sourceRevisionId: source?.published_revision_id ?? null,
            mode: input.translation?.mode ?? null,
          },
        },
        { where: exists, params: [input.id] },
      ),
    ]);
  } catch (error) {
    const unique = uniqueViolation(error);
    if (unique === 'document_locales.route_path') return fail(409, 'route_taken');
    if (unique === 'document_locales.document_id, document_locales.locale') {
      return fail(409, 'locale_exists');
    }
    if (
      unique === 'document_locales.id' ||
      unique === 'document_locales.document_id, document_locales.id'
    ) {
      return replay();
    }
    throw error;
  }
  if (results[0]?.meta.changes !== 1) {
    const current = await queryFirst<{ archived_at: string | null }>(
      db,
      'SELECT archived_at FROM documents WHERE id = ?',
      [documentId],
    );
    if (current?.archived_at) return archived();
    return fail(409, 'source_changed');
  }
  const created = await readLocale(db, input.id);
  return created ? ok(toDraftResponse(created), 201) : notFound();
}

export interface DocumentListQuery {
  type: DocumentType | null;
  archived: 'false' | 'true' | 'all';
  locale: Locale | null;
  q: string | null;
  cursor: { updatedAt: string; id: string } | null;
  limit: number;
}

function encodeCursor(updatedAt: string, id: string): string {
  return btoa(JSON.stringify([updatedAt, id]))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

function decodeCursor(value: string): { updatedAt: string; id: string } | null {
  try {
    const parsed: unknown = JSON.parse(atob(value.replaceAll('-', '+').replaceAll('_', '/')));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    ) {
      return { updatedAt: parsed[0], id: parsed[1] };
    }
  } catch {
    // Fall through: invalid cursor.
  }
  return null;
}

/** Validates `GET /documents` query parameters. */
export function parseDocumentListQuery(params: URLSearchParams): Result<DocumentListQuery> {
  const type = params.get('type');
  const archivedParam = params.get('archived') ?? 'false';
  const locale = params.get('locale');
  const q = params.get('q');
  const cursor = params.get('cursor');
  const limit = Number(params.get('limit') ?? '25');
  if (type !== null && !isDocumentType(type)) return fail(400, 'invalid_request');
  if (archivedParam !== 'false' && archivedParam !== 'true' && archivedParam !== 'all') {
    return fail(400, 'invalid_request');
  }
  if (locale !== null && !(locales as readonly string[]).includes(locale)) {
    return fail(400, 'invalid_request');
  }
  if (q !== null && q.length > 100) return fail(400, 'invalid_request');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(400, 'invalid_request');
  const decoded = cursor === null ? null : decodeCursor(cursor);
  if (cursor !== null && !decoded) return fail(400, 'invalid_request');
  return ok({
    type,
    archived: archivedParam,
    locale: locale as Locale | null,
    q: q === null || q.trim() === '' ? null : q.trim(),
    cursor: decoded,
    limit,
  });
}

/** Newest activity first; keyset pagination on `(updated_at, id)`. */
export async function listDocuments(
  db: D1Database,
  query: DocumentListQuery,
): Promise<Result<{ items: DocumentSummary[]; nextCursor: string | null }>> {
  const like = query.q ? `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%` : null;
  const rows = await queryAll<DocumentRowLite>(
    db,
    `SELECT d.id, d.type, d.created_at, d.updated_at, d.archived_at
       FROM documents AS d
      WHERE (?1 IS NULL OR d.type = ?1)
        AND (CASE ?2 WHEN 'false' THEN d.archived_at IS NULL
                     WHEN 'true' THEN d.archived_at IS NOT NULL
                     ELSE 1 END)
        AND (?3 IS NULL OR EXISTS (SELECT 1 FROM document_locales AS x
                                    WHERE x.document_id = d.id AND x.locale = ?3))
        AND (?4 IS NULL OR EXISTS (SELECT 1 FROM document_locales AS x
                                    WHERE x.document_id = d.id
                                      AND json_extract(x.draft_json, '$.title') LIKE ?4 ESCAPE '\\'))
        AND (?5 IS NULL OR d.updated_at < ?5 OR (d.updated_at = ?5 AND d.id < ?6))
      ORDER BY d.updated_at DESC, d.id DESC
      LIMIT ?7`,
    [
      query.type,
      query.archived,
      query.locale,
      like,
      query.cursor?.updatedAt ?? null,
      query.cursor?.id ?? null,
      query.limit + 1,
    ],
  );
  const page = rows.slice(0, query.limit);
  const localeRows = page.length
    ? await readLocalesOf(
        db,
        page.map((row) => row.id),
      )
    : [];
  const last = page[page.length - 1];
  return ok({
    items: page.map((document) => summarize(document, localeRows)),
    nextCursor: rows.length > query.limit && last ? encodeCursor(last.updated_at, last.id) : null,
  });
}
