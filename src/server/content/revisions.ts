/**
 * Revision history: checkpoints, retention, listing, and restoring a revision into a new draft.
 * Server-only.
 *
 * Revisions are immutable (trigger). Published revisions are never deleted (trigger). Checkpoints
 * beyond the newest `CHECKPOINT_RETENTION` per locale are pruned, except those referenced by any
 * column that points at `content_revisions` (restore sources, translation sources, approvals,
 * provenance) — so pruning never fails on a foreign key and never removes recovery metadata.
 */
import { auditStatement } from './audit';
import type { ContentContext } from './result';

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
