/**
 * Document types of the content engine. Single source for the list: the SQL `CHECK` on
 * `documents.type` (migration 0001) must match it, and src/server/db/schema.ts re-exports it.
 * Shared by server and browser code (no server imports).
 */
export const documentTypes = ['page', 'article', 'practice_area'] as const;
export type DocumentType = (typeof documentTypes)[number];

export function isDocumentType(value: unknown): value is DocumentType {
  return typeof value === 'string' && (documentTypes as readonly string[]).includes(value);
}
