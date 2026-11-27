/**
 * Translation review. Server-only.
 *
 * A translated locale's draft is "review required" (stored `ai_draft`) until a human with
 * `translations.review` approves **the exact current draft version** against the source's current
 * published revision. Any later draft change moves `draft_version`, which invalidates the approval
 * (and the save statement resets the stored status). Publishing records the approved source
 * revision as immutable provenance on the new revision; public freshness is computed from that
 * provenance only (view `published_translation_freshness`), so approving an unpublished draft
 * never changes what the live translation is considered.
 *
 * No AI provider exists (ORPA-004). `applyTranslationDraft` is the server-side hook a future
 * provider will use: it replaces the draft only on an explicit human action, keeps the previous
 * draft in a `before_translation` checkpoint, and always leaves the result "review required".
 */
import type { ApproveTranslationRequest, TranslationInfo } from '@/lib/content/api';
import { validateDraftContent } from '@/lib/content/schema';

import { auditStatement } from './audit';
import {
  draftConflict,
  hasValidApproval,
  readLocale,
  toLocaleSummary,
  type LocaleStateRow,
} from './locales';
import {
  archived,
  fail,
  invalidContent,
  notFound,
  ok,
  type ContentContext,
  type Result,
} from './result';
import { pruneCheckpoints, replaceDraft } from './revisions';

/**
 * `POST …/translation/approve { expectedDraftVersion, sourceRevisionId }`. Compare-and-set on both
 * the draft version (approve what was reviewed) and the source's current published revision.
 */
type ApprovalResult = Result<{ translation: TranslationInfo | null; changed: boolean }>;

/** Why an approval cannot be applied now, a truthful no-op, or `null` (go ahead). */
function approvalBlocker(
  row: LocaleStateRow,
  input: ApproveTranslationRequest,
): ApprovalResult | null {
  if (row.translation_status === 'original') return fail(409, 'not_translation');
  if (
    hasValidApproval(row) &&
    row.draft_version === input.expectedDraftVersion &&
    row.translation_approved_source_revision_id === input.sourceRevisionId
  ) {
    return ok({ translation: toLocaleSummary(row).translation, changed: false });
  }
  if (row.archived_at) return archived();
  if (row.draft_version !== input.expectedDraftVersion) return draftConflict(row);
  if (row.source_published_revision_id !== input.sourceRevisionId) {
    return fail(409, 'source_changed', {
      current: { sourcePublishedRevisionId: row.source_published_revision_id },
    });
  }
  return null;
}

/**
 * `POST …/translation/approve { expectedDraftVersion, sourceRevisionId }`. Compare-and-set on both
 * the draft version (approve what was reviewed) and the source's current published revision.
 */
export async function approveTranslation(
  ctx: ContentContext,
  localeId: string,
  input: ApproveTranslationRequest,
): Promise<ApprovalResult> {
  const { db } = ctx;
  const row = await readLocale(db, localeId);
  if (!row) return notFound();
  const blocked = approvalBlocker(row, input);
  if (blocked) return blocked;

  const now = ctx.now.toISOString();
  const precondition = `id = ? AND draft_version = ? AND translation_status <> 'original'
    AND (SELECT archived_at FROM documents WHERE id = document_locales.document_id) IS NULL
    AND (SELECT s.published_revision_id FROM document_locales AS s
          WHERE s.id = document_locales.translation_source_locale_id) = ?`;
  const params = [localeId, input.expectedDraftVersion, input.sourceRevisionId];
  const results = await db.batch([
    auditStatement(
      db,
      {
        action: 'translation.approve',
        entityType: 'document_locale',
        entityId: localeId,
        actorId: ctx.actorId,
        now: ctx.now,
        metadata: {
          draftVersion: input.expectedDraftVersion,
          sourceRevisionId: input.sourceRevisionId,
        },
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
        `UPDATE document_locales
            SET translation_status = 'approved', translation_source_revision_id = ?,
                translation_approved_draft_version = draft_version,
                translation_approved_source_revision_id = ?, translation_approved_at = ?,
                translation_approved_by = ?, updated_at = ?
          WHERE ${precondition}`,
      )
      .bind(input.sourceRevisionId, input.sourceRevisionId, now, ctx.actorId, now, ...params),
  ]);
  const after = await readLocale(db, localeId);
  if (!after) return notFound();
  if (results[2]?.meta.changes !== 1) {
    return approvalBlocker(after, input) ?? fail(409, 'draft_conflict');
  }
  return ok({ translation: toLocaleSummary(after).translation, changed: true });
}

/**
 * `POST …/translation/detach`: the locale becomes an independent original (no source, no
 * approval). Already published revisions keep their provenance until a new one is published.
 */
export async function detachTranslation(
  ctx: ContentContext,
  localeId: string,
): Promise<Result<{ translation: null; changed: boolean }>> {
  const { db } = ctx;
  const now = ctx.now.toISOString();
  const precondition = `id = ? AND translation_status <> 'original'
    AND (SELECT archived_at FROM documents WHERE id = document_locales.document_id) IS NULL`;
  const results = await db.batch([
    auditStatement(
      db,
      {
        action: 'translation.detach',
        entityType: 'document_locale',
        entityId: localeId,
        actorId: ctx.actorId,
        now: ctx.now,
      },
      {
        where: `EXISTS (SELECT 1 FROM document_locales WHERE ${precondition})`,
        params: [localeId],
      },
    ),
    db
      .prepare(
        `UPDATE document_locales
            SET translation_status = 'original', translation_source_locale_id = NULL,
                translation_source_revision_id = NULL, translation_approved_draft_version = NULL,
                translation_approved_source_revision_id = NULL, translation_approved_at = NULL,
                translation_approved_by = NULL, updated_at = ?
          WHERE ${precondition}`,
      )
      .bind(now, localeId),
  ]);
  if (results[1]?.meta.changes === 1) return ok({ translation: null, changed: true });
  const row = await readLocale(db, localeId);
  if (!row) return notFound();
  if (row.translation_status === 'original') return ok({ translation: null, changed: false });
  return archived();
}

export interface ApplyTranslationInput {
  localeId: string;
  expectedDraftVersion: number;
  requestId: string;
  /** The translated content (validated here). */
  content: unknown;
  /** The source's published revision the content was translated from. */
  sourceRevisionId: string;
}

/**
 * Server-side hook for a future translation provider (no HTTP endpoint in ORPA-004). Replaces a
 * translation's draft on an explicit human action: the previous draft — including manual edits —
 * is kept in a `before_translation` checkpoint, the result is "review required", and nothing is
 * published. Idempotent by `requestId`.
 */
export async function applyTranslationDraft(
  ctx: ContentContext,
  input: ApplyTranslationInput,
): Promise<Result<{ draftVersion: number; replayed: boolean }>> {
  const { db } = ctx;
  const row = await readLocale(db, input.localeId);
  if (!row) return notFound();
  if (row.translation_status === 'original') return fail(409, 'not_translation');
  const validated = validateDraftContent(row.document_type, input.content);
  if (!validated.ok) return invalidContent(validated.issues);

  /** A truthful replay / refusal, or `null` when the replacement may be attempted. */
  const blocker = (
    current: LocaleStateRow,
  ): Result<{ draftVersion: number; replayed: boolean }> | null => {
    if (current.draft_save_id === input.requestId) {
      return current.draft_version === input.expectedDraftVersion + 1 &&
        current.draft_json === validated.json
        ? ok({ draftVersion: current.draft_version, replayed: true })
        : fail(422, 'idempotency_key_reused');
    }
    if (current.archived_at) return archived();
    if (current.draft_version !== input.expectedDraftVersion) return draftConflict(current);
    if (current.source_published_revision_id !== input.sourceRevisionId) {
      return fail(409, 'source_changed', {
        current: { sourcePublishedRevisionId: current.source_published_revision_id },
      });
    }
    return null;
  };
  const blocked = blocker(row);
  if (blocked) return blocked;

  const applied = await replaceDraft(ctx, {
    localeId: input.localeId,
    expectedDraftVersion: input.expectedDraftVersion,
    requestId: input.requestId,
    json: validated.json,
    safetyReason: 'before_translation',
    linkage: { sql: '?', params: [input.sourceRevisionId] },
    status: 'review_required',
    audit: {
      action: 'translation.apply',
      metadata: {
        sourceRevisionId: input.sourceRevisionId,
        draftVersion: input.expectedDraftVersion + 1,
      },
    },
  });
  if (!applied) {
    const current = await readLocale(db, input.localeId);
    if (!current) return notFound();
    return blocker(current) ?? fail(409, 'draft_conflict');
  }
  await pruneCheckpoints(ctx, input.localeId);
  return ok({ draftVersion: input.expectedDraftVersion + 1, replayed: false });
}
