/**
 * Reading localized documents for the admin API: one query returns everything a summary needs
 * (draft metadata, publication, route lock, translation review and freshness, actor names).
 * Server-only.
 */
import type { Locale } from '@/i18n/config';
import type {
  ActorRef,
  DraftResponse,
  LocaleSummary,
  PublishedInfo,
  TranslationInfo,
} from '@/lib/content/api';
import type { DocumentType } from '@/lib/content/document-types';
import { parseStoredContent } from '@/lib/content/schema';
import { queryAll, queryFirst } from '@/server/db/query';
import type { TranslationStatus } from '@/server/db/schema';

import { fail } from './result';

export interface LocaleStateRow {
  id: string;
  document_id: string;
  locale: Locale;
  route_path: string;
  draft_json: string;
  draft_version: number;
  draft_saved_at: string | null;
  draft_saved_by: string | null;
  draft_save_id: string | null;
  published_revision_id: string | null;
  translation_status: TranslationStatus;
  translation_source_locale_id: string | null;
  translation_source_revision_id: string | null;
  translation_approved_draft_version: number | null;
  translation_approved_source_revision_id: string | null;
  translation_approved_at: string | null;
  translation_approved_by: string | null;
  title: string | null;
  document_type: DocumentType;
  archived_at: string | null;
  published_revision_number: number | null;
  published_at: string | null;
  published_draft_version: number | null;
  published_source_revision_id: string | null;
  source_locale: Locale | null;
  source_published_revision_id: string | null;
  route_locked: number;
  saved_by_name: string | null;
  approved_by_name: string | null;
}

const LOCALE_SELECT = `
  SELECT dl.id, dl.document_id, dl.locale, dl.route_path, dl.draft_json, dl.draft_version,
         dl.draft_saved_at, dl.draft_saved_by, dl.draft_save_id, dl.published_revision_id,
         dl.translation_status, dl.translation_source_locale_id, dl.translation_source_revision_id,
         dl.translation_approved_draft_version, dl.translation_approved_source_revision_id,
         dl.translation_approved_at, dl.translation_approved_by,
         json_extract(dl.draft_json, '$.title') AS title,
         d.type AS document_type, d.archived_at,
         pr.revision_number AS published_revision_number, pr.created_at AS published_at,
         pr.draft_version AS published_draft_version,
         pr.translation_source_revision_id AS published_source_revision_id,
         s.locale AS source_locale, s.published_revision_id AS source_published_revision_id,
         EXISTS (SELECT 1 FROM content_revisions AS x
                  WHERE x.document_locale_id = dl.id AND x.revision_type = 'published')
           AS route_locked,
         su.name AS saved_by_name, au.name AS approved_by_name
    FROM document_locales AS dl
    JOIN documents AS d ON d.id = dl.document_id
    LEFT JOIN content_revisions AS pr ON pr.id = dl.published_revision_id
    LEFT JOIN document_locales AS s ON s.id = dl.translation_source_locale_id
    LEFT JOIN users AS su ON su.id = dl.draft_saved_by
    LEFT JOIN users AS au ON au.id = dl.translation_approved_by`;

export function readLocale(db: D1Database, localeId: string): Promise<LocaleStateRow | null> {
  return queryFirst<LocaleStateRow>(db, `${LOCALE_SELECT} WHERE dl.id = ?`, [localeId]);
}

export function readLocalesOf(
  db: D1Database,
  documentIds: readonly string[],
): Promise<LocaleStateRow[]> {
  return queryAll<LocaleStateRow>(
    db,
    `${LOCALE_SELECT} WHERE dl.document_id IN (SELECT value FROM json_each(?))
      ORDER BY dl.document_id, dl.locale`,
    [JSON.stringify(documentIds)],
  );
}

export function actorRef(id: string | null, name: string | null): ActorRef | null {
  return id ? { id, name } : null;
}

/** A translation may be published only with an approval of the exact current draft version. */
export function hasValidApproval(row: LocaleStateRow): boolean {
  return (
    row.translation_status === 'approved' &&
    row.translation_approved_draft_version === row.draft_version &&
    row.translation_approved_source_revision_id !== null &&
    row.translation_approved_source_revision_id === row.translation_source_revision_id
  );
}

function publishedInfo(row: LocaleStateRow): PublishedInfo | null {
  if (
    !row.published_revision_id ||
    row.published_revision_number === null ||
    row.published_at === null ||
    row.published_draft_version === null
  ) {
    return null;
  }
  return {
    revisionId: row.published_revision_id,
    revisionNumber: row.published_revision_number,
    publishedAt: row.published_at,
    draftVersion: row.published_draft_version,
  };
}

function translationInfo(row: LocaleStateRow): TranslationInfo | null {
  if (
    row.translation_status === 'original' ||
    !row.source_locale ||
    !row.translation_source_revision_id
  ) {
    return null;
  }
  const approved = hasValidApproval(row);
  return {
    sourceLocale: row.source_locale,
    draftSourceRevisionId: row.translation_source_revision_id,
    draftSourceIsCurrent: row.translation_source_revision_id === row.source_published_revision_id,
    review: {
      state: approved ? 'approved' : 'required',
      approvedDraftVersion: row.translation_approved_draft_version,
      approvedSourceRevisionId: row.translation_approved_source_revision_id,
      approvedAt: row.translation_approved_at,
      approvedBy: actorRef(row.translation_approved_by, row.approved_by_name),
    },
    // Same rule as the published_translation_freshness view (migration 0003).
    published: row.published_source_revision_id
      ? {
          sourceRevisionId: row.published_source_revision_id,
          isOutdated: row.published_source_revision_id !== row.source_published_revision_id,
        }
      : null,
  };
}

export function toLocaleSummary(row: LocaleStateRow): LocaleSummary {
  const published = publishedInfo(row);
  return {
    id: row.id,
    locale: row.locale,
    routePath: row.route_path,
    title: typeof row.title === 'string' ? row.title : '',
    draftVersion: row.draft_version,
    draftSavedAt: row.draft_saved_at,
    published,
    hasUnpublishedChanges: published ? published.draftVersion !== row.draft_version : true,
    routeLocked: row.route_locked === 1,
    translation: translationInfo(row),
  };
}

export function toDraftResponse(row: LocaleStateRow): DraftResponse {
  return {
    ...toLocaleSummary(row),
    documentId: row.document_id,
    documentType: row.document_type,
    archived: row.archived_at !== null,
    content: parseStoredContent(row.document_type, row.draft_json)?.content ?? null,
    draftSavedBy: actorRef(row.draft_saved_by, row.saved_by_name),
  };
}

/** The structured body of a `draft_conflict`: what the client must reload. */
export function draftConflict(row: {
  draft_version: number;
  draft_saved_at: string | null;
  draft_saved_by: string | null;
  saved_by_name: string | null;
}) {
  return fail(409, 'draft_conflict', {
    current: {
      draftVersion: row.draft_version,
      savedAt: row.draft_saved_at,
      savedBy: actorRef(row.draft_saved_by, row.saved_by_name),
    },
  });
}
