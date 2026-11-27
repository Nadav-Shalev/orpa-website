/**
 * Published content for the public site. Server-only.
 *
 * The ONLY module that serves visitors. It reads the snapshot of a locale's published revision
 * for documents that are not archived — never `draft_json`, checkpoints, approval data, or
 * revision lists. Unknown, unpublished, and archived content are indistinguishable (`null`).
 */
import type { Locale } from '@/i18n/config';
import type { DocumentType } from '@/lib/content/document-types';
import { queryAll } from '@/server/db/query';

export interface PublishedCategory {
  id: string;
  slug: string;
  name: string;
}

async function activeCategories(
  db: D1Database,
  locale: Locale,
  ids: readonly string[],
): Promise<PublishedCategory[]> {
  if (ids.length === 0) return [];
  const rows = await queryAll<{
    id: string;
    slug_he: string;
    slug_en: string;
    name_he: string;
    name_en: string;
  }>(
    db,
    `SELECT id, slug_he, slug_en, name_he, name_en FROM categories
      WHERE archived_at IS NULL AND id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    return [
      locale === 'he'
        ? { id, slug: row.slug_he, name: row.name_he }
        : { id, slug: row.slug_en, name: row.name_en },
    ];
  });
}

export interface PublishedListItem {
  documentId: string;
  routePath: string;
  title: string;
  summary: string;
  publishedAt: string;
  /** Active categories of the published revision (articles only). */
  categories: PublishedCategory[];
}

export interface PublishedListQuery {
  type: DocumentType;
  locale: Locale;
  /** Only items whose **published** revision is assigned to this (active) category. */
  categoryId?: string;
  limit?: number;
  before?: { publishedAt: string; revisionId: string };
}

/**
 * Published, non-archived documents of one type and locale, newest publication first. Category
 * filtering reads the published snapshot, so draft assignments are never visible.
 */
export async function listPublished(
  db: D1Database,
  query: PublishedListQuery,
): Promise<PublishedListItem[]> {
  const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
  const rows = await queryAll<{
    document_id: string;
    route_path: string;
    title: unknown;
    summary: unknown;
    category_ids: string | null;
    published_at: string;
  }>(
    db,
    `SELECT dl.document_id, dl.route_path,
            json_extract(r.snapshot_json, '$.title') AS title,
            json_extract(r.snapshot_json, '$.summary') AS summary,
            json_extract(r.snapshot_json, '$.categoryIds') AS category_ids,
            r.created_at AS published_at
       FROM document_locales AS dl
       JOIN documents AS d ON d.id = dl.document_id
       JOIN content_revisions AS r ON r.id = dl.published_revision_id
      WHERE d.archived_at IS NULL AND d.type = ?1 AND dl.locale = ?2
        AND (?3 IS NULL OR EXISTS (
              SELECT 1 FROM json_each(r.snapshot_json, '$.categoryIds') AS c
               WHERE c.value = ?3
                 AND EXISTS (SELECT 1 FROM categories AS k
                              WHERE k.id = c.value AND k.archived_at IS NULL)))
        AND (?4 IS NULL OR r.created_at < ?4 OR (r.created_at = ?4 AND r.id < ?5))
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ?6`,
    [
      query.type,
      query.locale,
      query.categoryId ?? null,
      query.before?.publishedAt ?? null,
      query.before?.revisionId ?? null,
      limit,
    ],
  );
  const items: PublishedListItem[] = [];
  for (const row of rows) {
    const ids = row.category_ids ? (JSON.parse(row.category_ids) as string[]) : [];
    items.push({
      documentId: row.document_id,
      routePath: row.route_path,
      title: typeof row.title === 'string' ? row.title : '',
      summary: typeof row.summary === 'string' ? row.summary : '',
      publishedAt: row.published_at,
      categories: await activeCategories(db, query.locale, ids),
    });
  }
  return items;
}
