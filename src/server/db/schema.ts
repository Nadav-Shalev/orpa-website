/**
 * TypeScript mirror of migrations/0001_initial_schema.sql. The value lists must match the SQL
 * CHECK constraints; tests/db verifies that the database accepts every value listed here.
 * Locales come from src/i18n/config.ts (the single source of truth).
 */
import type { Locale } from '@/i18n/config';
import type { DocumentType } from '@/lib/content/document-types';

// Single source shared with the browser-side content contract.
export { documentTypes, type DocumentType } from '@/lib/content/document-types';

export const revisionTypes = ['checkpoint', 'published'] as const;
export type RevisionType = (typeof revisionTypes)[number];

/** `original` = authored in this locale; `ai_draft` = awaiting review; `approved` = reviewed. */
export const translationStatuses = ['original', 'ai_draft', 'approved'] as const;
export type TranslationStatus = (typeof translationStatuses)[number];

// Raw rows as D1 returns them: snake_case columns, JSON as text, UTC ISO-8601 timestamps.

export interface DocumentRow {
  id: string;
  type: DocumentType;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
}

export interface DocumentLocaleRow {
  id: string;
  document_id: string;
  locale: Locale;
  route_path: string;
  draft_json: string;
  draft_version: number;
  published_revision_id: string | null;
  translation_status: TranslationStatus;
  translation_source_locale_id: string | null;
  translation_source_revision_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContentRevisionRow {
  id: string;
  document_locale_id: string;
  revision_number: number;
  revision_type: RevisionType;
  snapshot_json: string;
  draft_version: number;
  restored_from_revision_id: string | null;
  created_by: string | null;
  created_at: string;
}
