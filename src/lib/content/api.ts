/**
 * Contract between the admin UI (ORPA-006) and the content API (`/api/admin/content/*`, served by
 * src/server/content/handler.ts). Shared by both sides, so it must stay free of server-only
 * imports. Request bodies are validated with the schemas below on the server; responses carry
 * stable error codes that the UI maps to translated messages.
 *
 * Neutral naming: the stored translation status `ai_draft` never appears here — a translation's
 * draft is either `review: 'required'` or `review: 'approved'`.
 */
import { z } from 'astro/zod';

import { locales, type Locale } from '@/i18n/config';

import { documentTypes, type DocumentType } from './document-types';
import { contentIdPattern, type ContentIssue } from './rich-text';
import { MAX_SLUG_LENGTH } from './routes';

export const CONTENT_API_BASE = '/api/admin/content';

export const contentErrorCodes = [
  'invalid_request',
  'invalid_content',
  'invalid_route',
  'payload_too_large',
  'not_found',
  'method_not_allowed',
  'forbidden',
  'session_expired',
  'rate_limited',
  'unavailable',
  'server_error',
  'draft_conflict',
  'document_archived',
  'idempotency_key_reused',
  'route_taken',
  'route_reserved',
  'route_locked',
  'route_conflict',
  'locale_exists',
  'source_not_published',
  'source_changed',
  'not_translation',
  'translation_review_required',
  'translation_outdated',
  'publication_conflict',
  'category_slug_taken',
] as const;
export type ContentErrorCode = (typeof contentErrorCodes)[number];

/** Largest accepted request body (bytes): content (≤ 256 KiB canonical) plus envelope. */
export const MAX_CONTENT_REQUEST_BYTES = 300 * 1024;

// ---------------------------------------------------------------------------------------------
// Requests

const uuid = z.uuid();
const id = z.string().regex(contentIdPattern);
const version = z.number().int().min(0);
const locale = z.enum(locales);
const slug = z.string().max(MAX_SLUG_LENGTH);
const categorySlug = z.string().min(1).max(MAX_SLUG_LENGTH);
const categoryName = z.string().max(100);

export const createDocumentRequest = z.strictObject({
  /** Client-generated id: retrying the same request returns the same document. */
  id: uuid,
  type: z.enum(documentTypes),
  locale,
  /** Empty for a home page (`/he`), otherwise a slug (see src/lib/content/routes.ts). */
  slug,
});

export const createLocaleRequest = z.strictObject({
  id: uuid,
  locale,
  slug,
  translation: z.strictObject({ sourceLocale: locale, mode: z.enum(['copy', 'blank']) }).optional(),
});

export const saveDraftRequest = z.strictObject({
  baseVersion: version,
  /** One id per save attempt; a retry of the same attempt reuses it (idempotency). */
  saveId: uuid,
  content: z.unknown(),
});

export const changeRouteRequest = z.strictObject({
  slug,
  /** The route the editor saw (optimistic concurrency). */
  expectedRoutePath: z.string().min(1).max(512),
});

export const publishRequest = z.strictObject({
  expectedDraftVersion: version,
  /** Required to publish a translation approved against a superseded source revision. */
  allowOutdatedTranslation: z.boolean().optional(),
});

export const unpublishRequest = z.strictObject({ expectedPublishedRevisionId: id });
export const checkpointRequest = z.strictObject({ expectedDraftVersion: version });
export const restoreRequest = z.strictObject({ expectedDraftVersion: version, requestId: uuid });
export const approveTranslationRequest = z.strictObject({
  expectedDraftVersion: version,
  sourceRevisionId: id,
});
export const emptyRequest = z.strictObject({});

export const createCategoryRequest = z.strictObject({
  id: uuid,
  slugHe: categorySlug,
  slugEn: categorySlug,
  nameHe: categoryName,
  nameEn: categoryName,
  sortOrder: z.number().int().min(-1_000_000).max(1_000_000),
});

export const updateCategoryRequest = createCategoryRequest
  .omit({ id: true })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: 'empty_update' });

export type CreateDocumentRequest = z.infer<typeof createDocumentRequest>;
export type CreateLocaleRequest = z.infer<typeof createLocaleRequest>;
export type SaveDraftRequest = z.infer<typeof saveDraftRequest>;
export type ChangeRouteRequest = z.infer<typeof changeRouteRequest>;
export type PublishRequest = z.infer<typeof publishRequest>;
export type UnpublishRequest = z.infer<typeof unpublishRequest>;
export type CheckpointRequest = z.infer<typeof checkpointRequest>;
export type RestoreRequest = z.infer<typeof restoreRequest>;
export type ApproveTranslationRequest = z.infer<typeof approveTranslationRequest>;
export type CreateCategoryRequest = z.infer<typeof createCategoryRequest>;
export type UpdateCategoryRequest = z.infer<typeof updateCategoryRequest>;

// ---------------------------------------------------------------------------------------------
// Responses

export interface ActorRef {
  id: string;
  /** `null` when the account no longer exists (actor ids are soft references). */
  name: string | null;
}

export interface PublishedInfo {
  revisionId: string;
  revisionNumber: number;
  publishedAt: string;
  draftVersion: number;
}

export interface TranslationReview {
  state: 'required' | 'approved';
  approvedDraftVersion: number | null;
  approvedSourceRevisionId: string | null;
  approvedAt: string | null;
  approvedBy: ActorRef | null;
}

export interface TranslationInfo {
  sourceLocale: Locale;
  /** Source revision the current draft is based on. */
  draftSourceRevisionId: string;
  /** Whether that is the source's current published revision. */
  draftSourceIsCurrent: boolean;
  review: TranslationReview;
  /** Freshness of the live translation (immutable provenance); `null` if nothing is published. */
  published: { sourceRevisionId: string; isOutdated: boolean } | null;
}

export interface LocaleSummary {
  id: string;
  locale: Locale;
  routePath: string;
  title: string;
  draftVersion: number;
  draftSavedAt: string | null;
  published: PublishedInfo | null;
  hasUnpublishedChanges: boolean;
  routeLocked: boolean;
  translation: TranslationInfo | null;
}

export interface DocumentSummary {
  id: string;
  type: DocumentType;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  locales: LocaleSummary[];
}

export interface DocumentDetail extends DocumentSummary {
  /** The most recent archive event: which revisions were live when it was archived. */
  lastArchive: {
    archivedAt: string;
    archivedBy: ActorRef | null;
    liveRevisions: Partial<Record<Locale, string>>;
  } | null;
}

export interface DraftResponse extends LocaleSummary {
  documentId: string;
  documentType: DocumentType;
  archived: boolean;
  /** Content upgraded to the current schema; `null` if the stored draft is unreadable. */
  content: unknown;
  draftSavedBy: ActorRef | null;
}

export interface SaveDraftResponse {
  draftVersion: number;
  savedAt: string;
  replayed: boolean;
  checkpointCreated: boolean;
}

export interface RevisionSummary {
  id: string;
  revisionNumber: number;
  type: 'checkpoint' | 'published';
  reason: 'auto' | 'manual' | 'before_restore' | 'restore' | 'before_translation' | null;
  draftVersion: number;
  createdAt: string;
  createdBy: ActorRef | null;
  restoredFromRevisionId: string | null;
  translationSourceRevisionId: string | null;
  isLive: boolean;
  wasLiveAtLastArchive: boolean;
}

export interface PublishResponse {
  revisionId: string;
  revisionNumber: number;
  publishedAt: string;
  alreadyPublished: boolean;
  translationOutdated: boolean;
}

export interface CategoryItem {
  id: string;
  slugHe: string;
  slugEn: string;
  nameHe: string;
  nameEn: string;
  sortOrder: number;
  archived: boolean;
}

export interface ContentErrorResponse {
  error: ContentErrorCode;
  /** For `invalid_content` / `invalid_request`: where the problems are (never the content). */
  issues?: ContentIssue[];
  /** For conflicts: the current server state the client should reload. */
  current?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isContentErrorCode(value: unknown): value is ContentErrorCode {
  return typeof value === 'string' && (contentErrorCodes as readonly string[]).includes(value);
}

export function isContentErrorResponse(value: unknown): value is ContentErrorResponse {
  return isRecord(value) && isContentErrorCode(value.error);
}

export function isSaveDraftResponse(value: unknown): value is SaveDraftResponse {
  return (
    isRecord(value) &&
    Number.isInteger(value.draftVersion) &&
    typeof value.savedAt === 'string' &&
    typeof value.replayed === 'boolean' &&
    typeof value.checkpointCreated === 'boolean'
  );
}
