/**
 * Audit statements for content operations. Each is an `INSERT … SELECT … WHERE <condition>` built
 * into the same `db.batch()` as the change it records, under the same precondition — so an audit
 * row exists exactly when the change happened (a failed compare-and-set writes no audit event).
 * Metadata never contains content, only identifiers, versions, and paths.
 */
import type { SqlValue } from '@/server/db/query';

export interface AuditEntry {
  action: string;
  entityType: 'document' | 'document_locale' | 'category';
  entityId: string;
  actorId: string;
  now: Date;
  metadata?: Record<string, unknown>;
}

export interface AuditCondition {
  /** SQL boolean expression (written in code, never from input); values are bound. */
  where: string;
  params?: readonly SqlValue[];
  /** Optional SQL expression producing the metadata JSON (instead of `entry.metadata`). */
  metadataSql?: string;
  metadataParams?: readonly SqlValue[];
}

export function auditStatement(
  db: D1Database,
  entry: AuditEntry,
  condition: AuditCondition = { where: '1' },
): D1PreparedStatement {
  const metadata = condition.metadataSql ?? '?';
  const metadataParams = condition.metadataSql
    ? (condition.metadataParams ?? [])
    : [JSON.stringify(entry.metadata ?? {})];
  return db
    .prepare(
      `INSERT INTO audit_events
         (id, occurred_at, actor_id, action, entity_type, entity_id, metadata_json)
       SELECT ?, ?, ?, ?, ?, ?, ${metadata}
        WHERE ${condition.where}`,
    )
    .bind(
      crypto.randomUUID(),
      entry.now.toISOString(),
      entry.actorId,
      entry.action,
      entry.entityType,
      entry.entityId,
      ...metadataParams,
      ...(condition.params ?? []),
    );
}
