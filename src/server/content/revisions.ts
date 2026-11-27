/**
 * Revision history: checkpoints, retention, listing, and restoring a revision into a new draft.
 * Server-only.
 *
 * Revisions are immutable (trigger). Published revisions are never deleted (trigger). Checkpoints
 * beyond the newest `CHECKPOINT_RETENTION` per locale are pruned, except those referenced by any
 * column that points at `content_revisions` (restore sources, translation sources, approvals,
 * provenance) — so pruning never fails on a foreign key and never removes recovery metadata.
 */
import type { CheckpointRequest, RestoreRequest, RevisionSummary } from '@/lib/content/api';
import type { DocumentType } from '@/lib/content/document-types';
import { parseStoredContent } from '@/lib/content/schema';
import { queryAll, queryFirst } from '@/server/db/query';
import type { CheckpointReason, RevisionType } from '@/server/db/schema';

import { auditStatement } from './audit';
import { actorRef, draftConflict } from './locales';
import {
  archived,
  fail,
  invalidContent,
  isForeignKeyViolation,
  notFound,
  ok,
  type ContentContext,
  type Result,
} from './result';

/** Newest checkpoints kept per locale (owner requirement: about 30). */
export const CHECKPOINT_RETENTION = 30;

/**
 * Every column that references `content_revisions.id`. A checkpoint referenced by any of them is
 * never pruned. tests/db checks this list against the schema's foreign keys.
 */
export const revisionReferences = [
  { table: 'content_revisions', column: 'restored_from_revision_id' },
  { table: 'content_revisions', column: 'translation_source_revision_id' },
  { table: 'document_locales', column: 'published_revision_id' },
  { table: 'document_locales', column: 'translation_source_revision_id' },
  { table: 'document_locales', column: 'translation_approved_source_revision_id' },
] as const;

/** `FROM … WHERE …` selecting the prunable checkpoints of one locale (3 positional params). */
const PRUNABLE = `
  FROM content_revisions AS c
 WHERE c.document_locale_id = ? AND c.revision_type = 'checkpoint'
   AND c.revision_number < COALESCE((
         SELECT MIN(k.revision_number) FROM (
           SELECT revision_number FROM content_revisions
            WHERE document_locale_id = ? AND revision_type = 'checkpoint'
            ORDER BY revision_number DESC LIMIT ?) AS k), 0)
   ${revisionReferences
     .map(
       ({ table, column }) =>
         `AND NOT EXISTS (SELECT 1 FROM ${table} AS ref WHERE ref.${column} = c.id)`,
     )
     .join('\n   ')}`;

/**
 * Deletes checkpoints beyond the retention limit (best effort: failures are logged and never
 * affect the operation that triggered pruning). One batch: an audit event with the count, then
 * the delete, under the same predicate.
 */
export async function pruneCheckpoints(ctx: ContentContext, localeId: string): Promise<void> {
  const params = [localeId, localeId, CHECKPOINT_RETENTION];
  try {
    await ctx.db.batch([
      auditStatement(
        ctx.db,
        {
          action: 'revision.prune',
          entityType: 'document_locale',
          entityId: localeId,
          actorId: ctx.actorId,
          now: ctx.now,
        },
        {
          where: `(SELECT COUNT(*) ${PRUNABLE}) > 0`,
          params,
          metadataSql: `json_object('deleted', (SELECT COUNT(*) ${PRUNABLE}), 'kept', ?)`,
          metadataParams: [...params, CHECKPOINT_RETENTION],
        },
      ),
      ctx.db
        .prepare(`DELETE FROM content_revisions WHERE id IN (SELECT c.id ${PRUNABLE})`)
        .bind(...params),
    ]);
  } catch (error) {
    console.error(
      `[content] checkpoint pruning failed: ${error instanceof Error ? error.name : 'unknown'}`,
    );
  }
}

interface RevisionRow {
  id: string;
  revision_number: number;
  revision_type: RevisionType;
  checkpoint_reason: CheckpointReason | null;
  draft_version: number;
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
  restored_from_revision_id: string | null;
  translation_source_revision_id: string | null;
  snapshot_json?: string;
}

const REVISION_COLUMNS = `r.id, r.revision_number, r.revision_type, r.checkpoint_reason,
  r.draft_version, r.created_at, r.created_by, u.name AS created_by_name,
  r.restored_from_revision_id, r.translation_source_revision_id`;

interface LocaleRevisionContext {
  document_id: string;
  document_type: DocumentType;
  locale: string;
  published_revision_id: string | null;
}

async function liveAtLastArchive(db: D1Database, documentId: string, locale: string) {
  const row = await queryFirst<{ metadata_json: string }>(
    db,
    `SELECT metadata_json FROM audit_events
      WHERE entity_type = 'document' AND entity_id = ? AND action = 'document.archive'
      ORDER BY occurred_at DESC LIMIT 1`,
    [documentId],
  );
  if (!row) return null;
  const metadata = JSON.parse(row.metadata_json) as { liveRevisions?: Record<string, unknown> };
  const value = metadata.liveRevisions?.[locale];
  return typeof value === 'string' ? value : null;
}

function summarize(
  row: RevisionRow,
  context: LocaleRevisionContext,
  archivedLive: string | null,
): RevisionSummary {
  return {
    id: row.id,
    revisionNumber: row.revision_number,
    type: row.revision_type,
    reason: row.checkpoint_reason,
    draftVersion: row.draft_version,
    createdAt: row.created_at,
    createdBy: actorRef(row.created_by, row.created_by_name),
    restoredFromRevisionId: row.restored_from_revision_id,
    translationSourceRevisionId: row.translation_source_revision_id,
    isLive: row.id === context.published_revision_id,
    wasLiveAtLastArchive: row.id === archivedLive,
  };
}

function readContext(db: D1Database, localeId: string) {
  return queryFirst<LocaleRevisionContext>(
    db,
    `SELECT dl.document_id, d.type AS document_type, dl.locale, dl.published_revision_id
       FROM document_locales AS dl JOIN documents AS d ON d.id = dl.document_id
      WHERE dl.id = ?`,
    [localeId],
  );
}

export interface RevisionListQuery {
  type: RevisionType | null;
  before: number | null;
  limit: number;
}

export function parseRevisionListQuery(params: URLSearchParams): Result<RevisionListQuery> {
  const type = params.get('type');
  const cursor = params.get('cursor');
  const limit = Number(params.get('limit') ?? '20');
  if (type !== null && type !== 'checkpoint' && type !== 'published') {
    return fail(400, 'invalid_request');
  }
  const before = cursor === null ? null : Number(cursor);
  if (before !== null && !(Number.isInteger(before) && before >= 1)) {
    return fail(400, 'invalid_request');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) return fail(400, 'invalid_request');
  return ok({ type: type as RevisionType | null, before, limit });
}

/** Revision metadata, newest first (keyset on `revision_number`); snapshots are not included. */
export async function listRevisions(
  db: D1Database,
  localeId: string,
  query: RevisionListQuery,
): Promise<Result<{ items: RevisionSummary[]; nextCursor: string | null }>> {
  const context = await readContext(db, localeId);
  if (!context) return notFound();
  const rows = await queryAll<RevisionRow>(
    db,
    `SELECT ${REVISION_COLUMNS}
       FROM content_revisions AS r LEFT JOIN users AS u ON u.id = r.created_by
      WHERE r.document_locale_id = ?1
        AND (?2 IS NULL OR r.revision_type = ?2)
        AND (?3 IS NULL OR r.revision_number < ?3)
      ORDER BY r.revision_number DESC
      LIMIT ?4`,
    [localeId, query.type, query.before, query.limit + 1],
  );
  const archivedLive = await liveAtLastArchive(db, context.document_id, context.locale);
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return ok({
    items: page.map((row) => summarize(row, context, archivedLive)),
    nextCursor: rows.length > query.limit && last ? String(last.revision_number) : null,
  });
}

/** One revision with its content (upgraded to the current schema) for preview or comparison. */
export async function getRevision(
  db: D1Database,
  localeId: string,
  revisionId: string,
): Promise<Result<{ revision: RevisionSummary; content: unknown }>> {
  const context = await readContext(db, localeId);
  if (!context) return notFound();
  const row = await queryFirst<RevisionRow>(
    db,
    `SELECT ${REVISION_COLUMNS}, r.snapshot_json
       FROM content_revisions AS r LEFT JOIN users AS u ON u.id = r.created_by
      WHERE r.id = ? AND r.document_locale_id = ?`,
    [revisionId, localeId],
  );
  if (!row) return notFound();
  const archivedLive = await liveAtLastArchive(db, context.document_id, context.locale);
  return ok({
    revision: summarize(row, context, archivedLive),
    content: parseStoredContent(context.document_type, row.snapshot_json ?? '')?.content ?? null,
  });
}

interface WriteStateRow {
  document_type: DocumentType;
  archived_at: string | null;
  draft_version: number;
  draft_saved_at: string | null;
  draft_saved_by: string | null;
  draft_save_id: string | null;
  saved_by_name: string | null;
}

function readWriteState(db: D1Database, localeId: string) {
  return queryFirst<WriteStateRow>(
    db,
    `SELECT d.type AS document_type, d.archived_at, dl.draft_version, dl.draft_saved_at,
            dl.draft_saved_by, dl.draft_save_id, u.name AS saved_by_name
       FROM document_locales AS dl
       JOIN documents AS d ON d.id = dl.document_id
       LEFT JOIN users AS u ON u.id = dl.draft_saved_by
      WHERE dl.id = ?`,
    [localeId],
  );
}

async function revisionSummaryById(db: D1Database, localeId: string, revisionId: string) {
  const result = await getRevision(db, localeId, revisionId);
  return result.ok ? result.value.revision : null;
}

/**
 * `POST …/checkpoints`: records the current draft as a manual checkpoint. Idempotent: if a
 * revision already captures this draft version, that revision is returned (200).
 */
export async function createCheckpoint(
  ctx: ContentContext,
  localeId: string,
  input: CheckpointRequest,
): Promise<Result<{ revision: RevisionSummary; created: boolean }>> {
  const { db } = ctx;
  const existing = async () => {
    const row = await queryFirst<{ id: string }>(
      db,
      `SELECT id FROM content_revisions WHERE document_locale_id = ? AND draft_version = ?
        ORDER BY revision_number DESC LIMIT 1`,
      [localeId, input.expectedDraftVersion],
    );
    return row ? revisionSummaryById(db, localeId, row.id) : null;
  };
  const classify = async (): Promise<Result<{ revision: RevisionSummary; created: boolean }>> => {
    const state = await readWriteState(db, localeId);
    if (!state) return notFound();
    if (state.archived_at) return archived();
    if (state.draft_version !== input.expectedDraftVersion) return draftConflict(state);
    const captured = await existing();
    return captured ? ok({ revision: captured, created: false }) : fail(500, 'server_error');
  };

  const state = await readWriteState(db, localeId);
  if (!state) return notFound();
  if (state.archived_at || state.draft_version !== input.expectedDraftVersion) return classify();
  const captured = await existing();
  if (captured) return ok({ revision: captured, created: false });

  const id = crypto.randomUUID();
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO content_revisions
           (id, document_locale_id, revision_number, revision_type, checkpoint_reason,
            snapshot_json, draft_version, created_by, created_at)
         SELECT ?, dl.id,
                (SELECT COALESCE(MAX(r.revision_number), 0) + 1 FROM content_revisions AS r
                  WHERE r.document_locale_id = dl.id),
                'checkpoint', 'manual', dl.draft_json, dl.draft_version, ?, ?
           FROM document_locales AS dl JOIN documents AS d ON d.id = dl.document_id
          WHERE dl.id = ? AND dl.draft_version = ? AND d.archived_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM content_revisions AS r
                             WHERE r.document_locale_id = dl.id AND r.draft_version = dl.draft_version)`,
      )
      .bind(id, ctx.actorId, ctx.now.toISOString(), localeId, input.expectedDraftVersion),
    auditStatement(
      db,
      {
        action: 'revision.checkpoint',
        entityType: 'document_locale',
        entityId: localeId,
        actorId: ctx.actorId,
        now: ctx.now,
        metadata: { revisionId: id, draftVersion: input.expectedDraftVersion },
      },
      { where: 'EXISTS (SELECT 1 FROM content_revisions WHERE id = ?)', params: [id] },
    ),
  ]);
  if (results[0]?.meta.changes !== 1) return classify();
  await pruneCheckpoints(ctx, localeId);
  const revision = await revisionSummaryById(db, localeId, id);
  return revision ? ok({ revision, created: true }, 201) : notFound();
}

export interface ReplaceDraftInput {
  localeId: string;
  expectedDraftVersion: number;
  requestId: string;
  /** Canonical JSON of the new draft (already validated and upgraded). */
  json: string;
  /** Reason of the safety checkpoint taken of the current draft first. */
  safetyReason: 'before_restore' | 'before_translation';
  /** Extra marker checkpoint (restore) recorded for the new draft, if any. */
  marker?: { restoredFromRevisionId: string };
  /** SQL assignment for `translation_source_revision_id` (bound params follow) or none. */
  linkage?: { sql: string; params: readonly (string | null)[] };
  /** Status after the change: approvals never survive a draft replacement. */
  status: 'keep' | 'review_required';
  audit: { action: string; metadata: Record<string, unknown> };
}

/**
 * Replaces a draft as one batch under the precondition "locale at `expectedDraftVersion`,
 * document not archived": safety checkpoint of the current draft (unless already captured),
 * optional marker checkpoint, document `updated_at`, audit event, and — last — the
 * compare-and-set update storing `requestId` in `draft_save_id`. Returns the batch results'
 * success flag (`false` = precondition failed; nothing changed).
 */
export async function replaceDraft(
  ctx: ContentContext,
  input: ReplaceDraftInput,
): Promise<boolean> {
  const { db } = ctx;
  const now = ctx.now.toISOString();
  const precondition = 'dl.id = ? AND dl.draft_version = ? AND d.archived_at IS NULL';
  const params = [input.localeId, input.expectedDraftVersion];
  const nextNumber = `(SELECT COALESCE(MAX(r.revision_number), 0) + 1 FROM content_revisions AS r
                        WHERE r.document_locale_id = dl.id)`;
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO content_revisions
           (id, document_locale_id, revision_number, revision_type, checkpoint_reason,
            snapshot_json, draft_version, created_by, created_at)
         SELECT ?, dl.id, ${nextNumber}, 'checkpoint', ?, dl.draft_json, dl.draft_version, ?, ?
           FROM document_locales AS dl JOIN documents AS d ON d.id = dl.document_id
          WHERE ${precondition}
            AND dl.draft_version > 0
            AND NOT EXISTS (SELECT 1 FROM content_revisions AS r
                             WHERE r.document_locale_id = dl.id AND r.draft_version = dl.draft_version)`,
      )
      .bind(crypto.randomUUID(), input.safetyReason, ctx.actorId, now, ...params),
  ];
  if (input.marker) {
    statements.push(
      db
        .prepare(
          `INSERT INTO content_revisions
             (id, document_locale_id, revision_number, revision_type, checkpoint_reason,
              snapshot_json, draft_version, restored_from_revision_id, created_by, created_at)
           SELECT ?, dl.id, ${nextNumber}, 'checkpoint', 'restore', ?, dl.draft_version + 1, ?, ?, ?
             FROM document_locales AS dl JOIN documents AS d ON d.id = dl.document_id
            WHERE ${precondition}`,
        )
        .bind(
          crypto.randomUUID(),
          input.json,
          input.marker.restoredFromRevisionId,
          ctx.actorId,
          now,
          ...params,
        ),
    );
  }
  statements.push(
    db
      .prepare(
        `UPDATE documents SET updated_at = ?
          WHERE id = (SELECT dl.document_id FROM document_locales AS dl
                        JOIN documents AS d ON d.id = dl.document_id WHERE ${precondition})`,
      )
      .bind(now, ...params),
    auditStatement(
      db,
      {
        action: input.audit.action,
        entityType: 'document_locale',
        entityId: input.localeId,
        actorId: ctx.actorId,
        now: ctx.now,
        metadata: input.audit.metadata,
      },
      {
        where: `EXISTS (SELECT 1 FROM document_locales AS dl JOIN documents AS d ON d.id = dl.document_id
                         WHERE ${precondition})`,
        params,
      },
    ),
  );
  const status =
    input.status === 'review_required'
      ? `translation_status = CASE WHEN translation_status = 'original' THEN 'original' ELSE 'ai_draft' END`
      : `translation_status = CASE WHEN translation_status = 'approved' THEN 'ai_draft' ELSE translation_status END`;
  const linkage = input.linkage ? `, translation_source_revision_id = ${input.linkage.sql}` : '';
  statements.push(
    db
      .prepare(
        `UPDATE document_locales
            SET draft_json = ?, draft_version = draft_version + 1, draft_saved_at = ?,
                draft_saved_by = ?, draft_save_id = ?, ${status}${linkage}, updated_at = ?
          WHERE id = ? AND draft_version = ?
            AND (SELECT archived_at FROM documents WHERE id = document_locales.document_id) IS NULL`,
      )
      .bind(
        input.json,
        now,
        ctx.actorId,
        input.requestId,
        ...(input.linkage?.params ?? []),
        now,
        ...params,
      ),
  );
  const results = await db.batch(statements);
  return results[results.length - 1]?.meta.changes === 1;
}

/**
 * `POST …/revisions/{revisionId}/restore`: copies a revision (upgraded to the current schema)
 * into a **new draft version**. Publication is unchanged; translation approval is invalidated by
 * the new version. Idempotent by `requestId`.
 */
export async function restoreRevision(
  ctx: ContentContext,
  localeId: string,
  revisionId: string,
  input: RestoreRequest,
): Promise<Result<{ draftVersion: number; restoredFromRevisionId: string; replayed: boolean }>> {
  const { db } = ctx;
  const state = await readWriteState(db, localeId);
  if (!state) return notFound();
  const revision = await queryFirst<{
    snapshot_json: string;
    translation_source_revision_id: string | null;
  }>(
    db,
    'SELECT snapshot_json, translation_source_revision_id FROM content_revisions WHERE id = ? AND document_locale_id = ?',
    [revisionId, localeId],
  );
  if (!revision) return notFound();
  const parsed = parseStoredContent(state.document_type, revision.snapshot_json);
  if (!parsed) return invalidContent([{ path: [], code: 'unreadable_revision' }]);

  const classify = async () => {
    const current = await readWriteState(db, localeId);
    if (!current) return notFound();
    if (current.draft_save_id === input.requestId) {
      const marker = await queryFirst<{ restored_from_revision_id: string | null }>(
        db,
        `SELECT restored_from_revision_id FROM content_revisions
          WHERE document_locale_id = ? AND checkpoint_reason = 'restore' AND draft_version = ?
          ORDER BY revision_number DESC LIMIT 1`,
        [localeId, input.expectedDraftVersion + 1],
      );
      if (
        current.draft_version === input.expectedDraftVersion + 1 &&
        marker?.restored_from_revision_id === revisionId
      ) {
        return ok({
          draftVersion: current.draft_version,
          restoredFromRevisionId: revisionId,
          replayed: true,
        });
      }
      return fail(422, 'idempotency_key_reused');
    }
    if (current.archived_at) return archived();
    return draftConflict(current);
  };
  if (state.archived_at || state.draft_version !== input.expectedDraftVersion) return classify();

  // A translated locale restored to a revision with provenance from its own source locale goes
  // back to being based on that source revision.
  const provenance = revision.translation_source_revision_id;
  let applied: boolean;
  try {
    applied = await replaceDraft(ctx, {
      localeId,
      expectedDraftVersion: input.expectedDraftVersion,
      requestId: input.requestId,
      json: parsed.json,
      safetyReason: 'before_restore',
      marker: { restoredFromRevisionId: revisionId },
      linkage: {
        sql: `CASE WHEN translation_status <> 'original' AND ? IS NOT NULL
                    AND (SELECT document_locale_id FROM content_revisions WHERE id = ?)
                        = translation_source_locale_id
                   THEN ? ELSE translation_source_revision_id END`,
        params: [provenance, provenance, provenance],
      },
      status: 'keep',
      audit: {
        action: 'revision.restore',
        metadata: {
          restoredFromRevisionId: revisionId,
          draftVersion: input.expectedDraftVersion + 1,
        },
      },
    });
  } catch (error) {
    // The source revision was pruned between the read and the batch: nothing was applied.
    if (isForeignKeyViolation(error)) return notFound();
    throw error;
  }
  if (!applied) return classify();
  await pruneCheckpoints(ctx, localeId);
  return ok({
    draftVersion: input.expectedDraftVersion + 1,
    restoredFromRevisionId: revisionId,
    replayed: false,
  });
}
