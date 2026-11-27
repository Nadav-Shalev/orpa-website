/**
 * Everything that changes what the public site shows: publish, unpublish, archive, unarchive, and
 * route changes. Server-only. (Future edge-cache purges belong here — docs/ORPA-004_PLAN.md §3.)
 *
 * Invariants: a published revision is a new immutable row copied server-side from the stored
 * draft at the expected version; only that locale's pointer moves; nothing publishes
 * automatically; every write is one batch whose statements share one precondition, and the
 * outcome is decided by the primary statement's `meta.changes` — a failed compare-and-set returns
 * a conflict, never success, and writes no audit event.
 */
import type {
  ChangeRouteRequest,
  PublishRequest,
  PublishResponse,
  UnpublishRequest,
} from '@/lib/content/api';
import { buildRoutePath, isReservedRoutePath } from '@/lib/content/routes';
import {
  collectReferences,
  parseStoredContent,
  publishIssues,
  type ContentIssue,
} from '@/lib/content/schema';
import { queryAll, queryFirst } from '@/server/db/query';

import { auditStatement } from './audit';
import { draftConflict, hasValidApproval, readLocale, type LocaleStateRow } from './locales';
import {
  archived,
  fail,
  invalidContent,
  notFound,
  ok,
  uniqueViolation,
  type ContentContext,
  type Result,
} from './result';

/** Source revision a translation's next published revision records as provenance. */
function provenanceOf(row: LocaleStateRow): string | null {
  return row.translation_status === 'original' ? null : row.translation_approved_source_revision_id;
}

/** Publish-level validation that needs the database: referenced categories and documents. */
async function referenceIssues(
  db: D1Database,
  row: LocaleStateRow,
  issues: ContentIssue[],
): Promise<void> {
  const parsed = parseStoredContent(row.document_type, row.draft_json);
  if (!parsed) {
    issues.push({ path: [], code: 'unreadable_content' });
    return;
  }
  issues.push(...publishIssues(row.document_type, parsed.content));
  const refs = collectReferences(row.document_type, parsed.content);
  if (refs.categories.length) {
    const missing = await queryAll<{ value: string }>(
      db,
      `SELECT value FROM json_each(?)
        WHERE value NOT IN (SELECT id FROM categories WHERE archived_at IS NULL)`,
      [JSON.stringify(refs.categories.map((ref) => ref.id))],
    );
    const unknown = new Set(missing.map((item) => item.value));
    for (const ref of refs.categories) {
      if (unknown.has(ref.id)) issues.push({ path: ref.path, code: 'unknown_category' });
    }
  }
  if (refs.documents.length) {
    const missing = await queryAll<{ value: string }>(
      db,
      `SELECT value FROM json_each(?)
        WHERE value NOT IN (SELECT id FROM documents WHERE type = 'practice_area')`,
      [JSON.stringify(refs.documents.map((ref) => ref.id))],
    );
    const unknown = new Set(missing.map((item) => item.value));
    for (const ref of refs.documents) {
      if (unknown.has(ref.id)) issues.push({ path: ref.path, code: 'unknown_document' });
    }
  }
}

/** Why a publish cannot happen now (in the order a client should resolve them), or `null`. */
function publishBlocker(
  row: LocaleStateRow,
  input: PublishRequest,
): Result<PublishResponse> | null {
  if (row.archived_at) return archived();
  if (row.draft_version !== input.expectedDraftVersion) return draftConflict(row);
  if (row.translation_status !== 'original') {
    if (!hasValidApproval(row)) return fail(409, 'translation_review_required');
    const outdated =
      row.translation_approved_source_revision_id !== row.source_published_revision_id;
    if (outdated && !input.allowOutdatedTranslation) {
      return fail(409, 'translation_outdated', {
        current: {
          approvedSourceRevisionId: row.translation_approved_source_revision_id,
          sourcePublishedRevisionId: row.source_published_revision_id,
        },
      });
    }
  }
  return null;
}

function alreadyPublished(row: LocaleStateRow): Result<PublishResponse> | null {
  if (
    row.published_revision_id &&
    row.published_draft_version === row.draft_version &&
    row.published_source_revision_id === provenanceOf(row) &&
    row.published_revision_number !== null &&
    row.published_at !== null
  ) {
    return ok({
      revisionId: row.published_revision_id,
      revisionNumber: row.published_revision_number,
      publishedAt: row.published_at,
      alreadyPublished: true,
      translationOutdated:
        row.published_source_revision_id !== null &&
        row.published_source_revision_id !== row.source_published_revision_id,
    });
  }
  return null;
}

export async function publishLocale(
  ctx: ContentContext,
  localeId: string,
  input: PublishRequest,
): Promise<Result<PublishResponse>> {
  const { db } = ctx;
  const row = await readLocale(db, localeId);
  if (!row) return notFound();
  const blocked = publishBlocker(row, input);
  if (blocked) return blocked;
  const repeat = alreadyPublished(row);
  if (repeat) return repeat;

  const issues: ContentIssue[] = [];
  await referenceIssues(db, row, issues);
  if (issues.length) return invalidContent(issues.slice(0, 50));

  const id = crypto.randomUUID();
  const now = ctx.now.toISOString();
  const provenance = provenanceOf(row);
  const exists = 'EXISTS (SELECT 1 FROM content_revisions WHERE id = ?)';
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO content_revisions
           (id, document_locale_id, revision_number, revision_type, snapshot_json, draft_version,
            translation_source_revision_id, created_by, created_at)
         SELECT ?, dl.id,
                (SELECT COALESCE(MAX(r.revision_number), 0) + 1 FROM content_revisions AS r
                  WHERE r.document_locale_id = dl.id),
                'published', dl.draft_json, dl.draft_version,
                CASE WHEN dl.translation_status = 'original' THEN NULL
                     ELSE dl.translation_approved_source_revision_id END,
                ?, ?
           FROM document_locales AS dl JOIN documents AS d ON d.id = dl.document_id
          WHERE dl.id = ? AND dl.draft_version = ? AND d.archived_at IS NULL
            AND (dl.translation_status = 'original'
                 OR (dl.translation_status = 'approved'
                     AND dl.translation_approved_draft_version = dl.draft_version
                     AND dl.translation_approved_source_revision_id IS dl.translation_source_revision_id
                     AND (? = 1 OR dl.translation_approved_source_revision_id IS
                          (SELECT s.published_revision_id FROM document_locales AS s
                            WHERE s.id = dl.translation_source_locale_id))))
            AND NOT EXISTS (
                  SELECT 1 FROM content_revisions AS p
                   WHERE p.id = dl.published_revision_id
                     AND p.draft_version = dl.draft_version
                     AND p.translation_source_revision_id IS
                         (CASE WHEN dl.translation_status = 'original' THEN NULL
                               ELSE dl.translation_approved_source_revision_id END))`,
      )
      .bind(
        id,
        ctx.actorId,
        now,
        localeId,
        input.expectedDraftVersion,
        input.allowOutdatedTranslation ? 1 : 0,
      ),
    db
      .prepare(
        `UPDATE document_locales SET published_revision_id = ?, updated_at = ?
          WHERE id = ? AND ${exists}`,
      )
      .bind(id, now, localeId, id),
    db
      .prepare(`UPDATE documents SET updated_at = ? WHERE id = ? AND ${exists}`)
      .bind(now, row.document_id, id),
    auditStatement(
      db,
      {
        action: 'document.publish',
        entityType: 'document_locale',
        entityId: localeId,
        actorId: ctx.actorId,
        now: ctx.now,
        metadata: {
          revisionId: id,
          draftVersion: input.expectedDraftVersion,
          translationSourceRevisionId: provenance,
          ...(provenance ? { approvedBy: row.translation_approved_by } : {}),
        },
      },
      { where: exists, params: [id] },
    ),
  ]);

  if (results[0]?.meta.changes !== 1) {
    const current = await readLocale(db, localeId);
    if (!current) return notFound();
    return (
      publishBlocker(current, input) ?? alreadyPublished(current) ?? fail(409, 'draft_conflict')
    );
  }
  const published = await queryFirst<{ revision_number: number }>(
    db,
    'SELECT revision_number FROM content_revisions WHERE id = ?',
    [id],
  );
  return ok({
    revisionId: id,
    revisionNumber: published?.revision_number ?? 0,
    publishedAt: now,
    alreadyPublished: false,
    translationOutdated: provenance !== null && provenance !== row.source_published_revision_id,
  });
}

/**
 * Takes one locale offline. The caller names the revision it saw as published, so a newer
 * publication by someone else is never cancelled (`409 publication_conflict`). Repeating an
 * unpublish of an offline locale is a no-op.
 */
export async function unpublishLocale(
  ctx: ContentContext,
  localeId: string,
  input: UnpublishRequest,
): Promise<Result<{ changed: boolean }>> {
  const { db } = ctx;
  const now = ctx.now.toISOString();
  const precondition = 'id = ? AND published_revision_id = ?';
  const params = [localeId, input.expectedPublishedRevisionId];
  const results = await db.batch([
    auditStatement(
      db,
      {
        action: 'document.unpublish',
        entityType: 'document_locale',
        entityId: localeId,
        actorId: ctx.actorId,
        now: ctx.now,
        metadata: { revisionId: input.expectedPublishedRevisionId },
      },
      { where: `EXISTS (SELECT 1 FROM document_locales WHERE ${precondition})`, params },
    ),
    db
      .prepare(
        `UPDATE documents SET updated_at = ?
          WHERE id = (SELECT document_id FROM document_locales WHERE ${precondition})`,
      )
      .bind(now, ...params),
    db
      .prepare(
        `UPDATE document_locales SET published_revision_id = NULL, updated_at = ?
          WHERE ${precondition}`,
      )
      .bind(now, ...params),
  ]);
  if (results[2]?.meta.changes === 1) return ok({ changed: true });

  const current = await readLocale(db, localeId);
  if (!current) return notFound();
  if (!current.published_revision_id) return ok({ changed: false });
  return fail(409, 'publication_conflict', {
    current: {
      publishedRevisionId: current.published_revision_id,
      revisionNumber: current.published_revision_number,
      publishedAt: current.published_at,
    },
  });
}

/**
 * Archives a document: removes every locale from the public site (clears the published pointers)
 * and keeps all history. The audit event records which revisions were live.
 */
export async function archiveDocument(
  ctx: ContentContext,
  documentId: string,
): Promise<Result<{ archived: true; changed: boolean }>> {
  const { db } = ctx;
  const now = ctx.now.toISOString();
  const results = await db.batch([
    auditStatement(
      db,
      {
        action: 'document.archive',
        entityType: 'document',
        entityId: documentId,
        actorId: ctx.actorId,
        now: ctx.now,
      },
      {
        where: 'EXISTS (SELECT 1 FROM documents WHERE id = ? AND archived_at IS NULL)',
        params: [documentId],
        metadataSql: `json_object('liveRevisions', json((
          SELECT json_group_object(locale, published_revision_id) FROM document_locales
           WHERE document_id = ? AND published_revision_id IS NOT NULL)))`,
        metadataParams: [documentId],
      },
    ),
    db
      .prepare(
        `UPDATE document_locales SET published_revision_id = NULL, updated_at = ?
          WHERE document_id = ? AND published_revision_id IS NOT NULL
            AND (SELECT archived_at FROM documents WHERE id = ?) IS NULL`,
      )
      .bind(now, documentId, documentId),
    db
      .prepare(
        `UPDATE documents SET archived_at = ?, archived_by = ?, updated_at = ?
          WHERE id = ? AND archived_at IS NULL`,
      )
      .bind(now, ctx.actorId, now, documentId),
  ]);
  if (results[2]?.meta.changes === 1) return ok({ archived: true, changed: true });
  const exists = await queryFirst(db, 'SELECT 1 FROM documents WHERE id = ?', [documentId]);
  return exists ? ok({ archived: true, changed: false }) : notFound();
}

/** Restores an archived document to the admin. Nothing becomes public: every locale stays offline. */
export async function unarchiveDocument(
  ctx: ContentContext,
  documentId: string,
): Promise<Result<{ archived: false; changed: boolean }>> {
  const { db } = ctx;
  const results = await db.batch([
    auditStatement(
      db,
      {
        action: 'document.unarchive',
        entityType: 'document',
        entityId: documentId,
        actorId: ctx.actorId,
        now: ctx.now,
      },
      {
        where: 'EXISTS (SELECT 1 FROM documents WHERE id = ? AND archived_at IS NOT NULL)',
        params: [documentId],
      },
    ),
    db
      .prepare(
        `UPDATE documents SET archived_at = NULL, archived_by = NULL, updated_at = ?
          WHERE id = ? AND archived_at IS NOT NULL`,
      )
      .bind(ctx.now.toISOString(), documentId),
  ]);
  if (results[1]?.meta.changes === 1) return ok({ archived: false, changed: true });
  const exists = await queryFirst(db, 'SELECT 1 FROM documents WHERE id = ?', [documentId]);
  return exists ? ok({ archived: false, changed: false }) : notFound();
}

/**
 * Changes the URL of a locale that has **never** been published (a URL that was ever public stays
 * fixed until redirect support exists: `409 route_locked`). Optimistic concurrency on the route
 * the editor saw (`409 route_conflict`).
 */
export async function changeRoute(
  ctx: ContentContext,
  localeId: string,
  input: ChangeRouteRequest,
): Promise<Result<{ routePath: string; changed: boolean }>> {
  const { db } = ctx;
  const row = await readLocale(db, localeId);
  if (!row) return notFound();
  const routePath = buildRoutePath(row.document_type, row.locale, input.slug);
  if (!routePath) return fail(422, 'invalid_route');

  const classify = async (): Promise<Result<{ routePath: string; changed: boolean }>> => {
    const current = await readLocale(db, localeId);
    if (!current) return notFound();
    if (current.route_locked === 1) return fail(409, 'route_locked');
    if (current.archived_at) return archived();
    if (current.route_path === routePath) return ok({ routePath, changed: false });
    return fail(409, 'route_conflict', { current: { routePath: current.route_path } });
  };
  if (
    row.route_locked === 1 ||
    row.archived_at ||
    row.route_path !== input.expectedRoutePath ||
    row.route_path === routePath
  ) {
    return classify();
  }
  if (isReservedRoutePath(routePath)) return fail(409, 'route_reserved');

  const now = ctx.now.toISOString();
  const precondition = `id = ? AND route_path = ? AND route_path <> ?
    AND NOT EXISTS (SELECT 1 FROM content_revisions AS r
                     WHERE r.document_locale_id = document_locales.id AND r.revision_type = 'published')
    AND (SELECT archived_at FROM documents WHERE id = document_locales.document_id) IS NULL`;
  const params = [localeId, input.expectedRoutePath, routePath];
  let results: D1Result[];
  try {
    results = await db.batch([
      auditStatement(
        db,
        {
          action: 'document_locale.route_change',
          entityType: 'document_locale',
          entityId: localeId,
          actorId: ctx.actorId,
          now: ctx.now,
          metadata: { from: input.expectedRoutePath, to: routePath },
        },
        { where: `EXISTS (SELECT 1 FROM document_locales WHERE ${precondition})`, params },
      ),
      db
        .prepare(
          `UPDATE documents SET updated_at = ?
            WHERE id = (SELECT document_id FROM document_locales WHERE ${precondition})`,
        )
        .bind(now, ...params),
      db
        .prepare(`UPDATE document_locales SET route_path = ?, updated_at = ? WHERE ${precondition}`)
        .bind(routePath, now, ...params),
    ]);
  } catch (error) {
    if (uniqueViolation(error) === 'document_locales.route_path') return fail(409, 'route_taken');
    throw error;
  }
  return results[2]?.meta.changes === 1 ? ok({ routePath, changed: true }) : classify();
}
