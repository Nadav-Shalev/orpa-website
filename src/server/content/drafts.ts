/**
 * Draft autosave with optimistic concurrency and idempotent retries. Server-only.
 *
 * Contract (docs/ORPA-004_PLAN.md §6): `{ baseVersion, saveId, content }`. A 200 is returned only
 * when the request's exact payload is the current draft at the returned version — either applied
 * now or a retry of the same request (`saveId`) with identical content and nothing newer. No
 * request ever overwrites a newer version (compare-and-set on `draft_version`); a stale request
 * gets `409 draft_conflict` with the current state; reusing a `saveId` for other content gets
 * `422 idempotency_key_reused`. The published revision is never touched.
 *
 * One `db.batch()` under one precondition (locale at `baseVersion`, document not archived): an
 * automatic checkpoint of the previous draft (at most every 15 minutes of activity), the
 * document's `updated_at`, and — last — the compare-and-set update itself.
 */
import type { SaveDraftRequest, SaveDraftResponse } from '@/lib/content/api';
import type { DocumentType } from '@/lib/content/document-types';
import { validateDraftContent } from '@/lib/content/schema';
import { queryFirst } from '@/server/db/query';

import { draftConflict } from './locales';
import {
  archived,
  fail,
  invalidContent,
  notFound,
  ok,
  type ContentContext,
  type Result,
} from './result';
import { pruneCheckpoints } from './revisions';

/** Minimum time between automatic checkpoints of one locale. */
export const AUTO_CHECKPOINT_INTERVAL_MS = 15 * 60 * 1000;

interface DraftStateRow {
  document_type: DocumentType;
  archived_at: string | null;
  draft_json: string;
  draft_version: number;
  draft_saved_at: string | null;
  draft_saved_by: string | null;
  draft_save_id: string | null;
  saved_by_name: string | null;
}

function readDraftState(db: D1Database, localeId: string): Promise<DraftStateRow | null> {
  return queryFirst<DraftStateRow>(
    db,
    `SELECT d.type AS document_type, d.archived_at, dl.draft_json, dl.draft_version,
            dl.draft_saved_at, dl.draft_saved_by, dl.draft_save_id, u.name AS saved_by_name
       FROM document_locales AS dl
       JOIN documents AS d ON d.id = dl.document_id
       LEFT JOIN users AS u ON u.id = dl.draft_saved_by
      WHERE dl.id = ?`,
    [localeId],
  );
}

/**
 * Classifies a save that did not apply. Replay is checked first: if this exact request already
 * produced the current draft, saying so is the truth (even if the document was archived since).
 */
function classify(
  row: DraftStateRow,
  input: SaveDraftRequest,
  json: string,
): Result<SaveDraftResponse> {
  if (row.draft_save_id === input.saveId) {
    if (row.draft_version === input.baseVersion + 1 && row.draft_json === json) {
      return ok({
        draftVersion: row.draft_version,
        savedAt: row.draft_saved_at ?? '',
        replayed: true,
        checkpointCreated: false,
      });
    }
    return fail(422, 'idempotency_key_reused');
  }
  if (row.archived_at) return archived();
  return draftConflict(row);
}

export async function saveDraft(
  ctx: ContentContext,
  localeId: string,
  input: SaveDraftRequest,
): Promise<Result<SaveDraftResponse>> {
  const { db } = ctx;
  const before = await readDraftState(db, localeId);
  if (!before) return notFound();
  const validated = validateDraftContent(before.document_type, input.content);
  if (!validated.ok) return invalidContent(validated.issues);
  // The latest applied request id never applies twice: it is a replay or a reused key.
  if (
    before.draft_save_id === input.saveId ||
    before.draft_version !== input.baseVersion ||
    before.archived_at
  ) {
    return classify(before, input, validated.json);
  }

  const now = ctx.now.toISOString();
  const checkpointCutoff = new Date(ctx.now.getTime() - AUTO_CHECKPOINT_INTERVAL_MS).toISOString();
  const precondition = 'dl.id = ? AND dl.draft_version = ? AND d.archived_at IS NULL';
  const preconditionParams = [localeId, input.baseVersion];
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO content_revisions
           (id, document_locale_id, revision_number, revision_type, checkpoint_reason,
            snapshot_json, draft_version, created_by, created_at)
         SELECT ?, dl.id,
                (SELECT COALESCE(MAX(r.revision_number), 0) + 1 FROM content_revisions AS r
                  WHERE r.document_locale_id = dl.id),
                'checkpoint', 'auto', dl.draft_json, dl.draft_version, ?, ?
           FROM document_locales AS dl JOIN documents AS d ON d.id = dl.document_id
          WHERE ${precondition}
            AND dl.draft_version > 0
            AND NOT EXISTS (SELECT 1 FROM content_revisions AS r
                             WHERE r.document_locale_id = dl.id AND r.draft_version = dl.draft_version)
            AND NOT EXISTS (SELECT 1 FROM content_revisions AS r
                             WHERE r.document_locale_id = dl.id AND r.created_at > ?)`,
      )
      .bind(crypto.randomUUID(), ctx.actorId, now, ...preconditionParams, checkpointCutoff),
    db
      .prepare(
        `UPDATE documents SET updated_at = ?
          WHERE id = (SELECT dl.document_id FROM document_locales AS dl
                        JOIN documents AS d ON d.id = dl.document_id
                       WHERE ${precondition})`,
      )
      .bind(now, ...preconditionParams),
    db
      .prepare(
        `UPDATE document_locales
            SET draft_json = ?, draft_version = draft_version + 1, draft_saved_at = ?,
                draft_saved_by = ?, draft_save_id = ?,
                translation_status = CASE WHEN translation_status = 'approved' THEN 'ai_draft'
                                          ELSE translation_status END,
                updated_at = ?
          WHERE id = ? AND draft_version = ?
            AND (SELECT archived_at FROM documents WHERE id = document_locales.document_id) IS NULL`,
      )
      .bind(validated.json, now, ctx.actorId, input.saveId, now, localeId, input.baseVersion),
  ]);

  if (results[2]?.meta.changes !== 1) {
    const after = await readDraftState(db, localeId);
    return after ? classify(after, input, validated.json) : notFound();
  }
  const checkpointCreated = results[0]?.meta.changes === 1;
  if (checkpointCreated) await pruneCheckpoints(ctx, localeId);
  return ok({
    draftVersion: input.baseVersion + 1,
    savedAt: now,
    replayed: false,
    checkpointCreated,
  });
}
