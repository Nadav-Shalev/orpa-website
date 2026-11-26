import type { Locale } from '@/i18n/config';

import { parseJsonObject, type JsonObject } from './json';
import { queryFirst } from './query';
import type { DocumentLocaleRow, DocumentType, TranslationStatus } from './schema';

export interface DocumentLocale {
  id: string;
  documentId: string;
  documentType: DocumentType;
  locale: Locale;
  routePath: string;
  draft: JsonObject;
  draftVersion: number;
  publishedRevisionId: string | null;
  translationStatus: TranslationStatus;
  archivedAt: string | null;
  updatedAt: string;
}

type DocumentLocaleQueryRow = Pick<
  DocumentLocaleRow,
  | 'id'
  | 'document_id'
  | 'locale'
  | 'route_path'
  | 'draft_json'
  | 'draft_version'
  | 'published_revision_id'
  | 'translation_status'
  | 'updated_at'
> & { document_type: DocumentType; archived_at: string | null };

/**
 * Looks up a localized document by its canonical route path (e.g. `/he/about`), archived ones
 * included. Returns the working draft: public pages must render the published revision instead
 * (ORPA-004/005). Read-only.
 */
export async function findDocumentLocaleByRoute(
  db: D1Database,
  routePath: string,
): Promise<DocumentLocale | null> {
  const row = await queryFirst<DocumentLocaleQueryRow>(
    db,
    `SELECT dl.id, dl.document_id, dl.locale, dl.route_path, dl.draft_json, dl.draft_version,
            dl.published_revision_id, dl.translation_status, dl.updated_at,
            d.type AS document_type, d.archived_at
       FROM document_locales AS dl
       JOIN documents AS d ON d.id = dl.document_id
      WHERE dl.route_path = ?`,
    [routePath],
  );
  if (!row) return null;

  return {
    id: row.id,
    documentId: row.document_id,
    documentType: row.document_type,
    locale: row.locale,
    routePath: row.route_path,
    draft: parseJsonObject(row.draft_json),
    draftVersion: row.draft_version,
    publishedRevisionId: row.published_revision_id,
    translationStatus: row.translation_status,
    archivedAt: row.archived_at,
    updatedAt: row.updated_at,
  };
}
