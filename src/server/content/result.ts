/**
 * Outcome of a content operation, independent of HTTP: the handler turns it into a response and
 * tests assert it directly. Failures carry a stable error code and, where useful, the problem
 * locations (`issues`) or the current server state (`current`) — never stored content.
 */
import type { ContentErrorCode } from '@/lib/content/api';
import type { ContentIssue } from '@/lib/content/schema';

export interface Success<T> {
  ok: true;
  status: 200 | 201;
  value: T;
}

export interface Failure {
  ok: false;
  status: 400 | 401 | 403 | 404 | 405 | 409 | 413 | 422 | 429 | 500 | 503;
  error: ContentErrorCode;
  issues?: ContentIssue[];
  current?: Record<string, unknown>;
}

export type Result<T> = Success<T> | Failure;

export function ok<T>(value: T, status: 200 | 201 = 200): Success<T> {
  return { ok: true, status, value };
}

export function fail(
  status: Failure['status'],
  error: ContentErrorCode,
  extra: Pick<Failure, 'issues' | 'current'> = {},
): Failure {
  return { ok: false, status, error, ...extra };
}

export const notFound = (): Failure => fail(404, 'not_found');
export const archived = (): Failure => fail(409, 'document_archived');
export const invalidContent = (issues: ContentIssue[]): Failure =>
  fail(422, 'invalid_content', { issues });

/** D1 reports constraint failures as `D1_ERROR: UNIQUE constraint failed: <table>.<columns>: …`. */
export function uniqueViolation(error: unknown): string | null {
  const message = error instanceof Error ? error.message : '';
  const match = /UNIQUE constraint failed: ([^:]+)/.exec(message);
  return match?.[1]?.trim() ?? null;
}

export function isForeignKeyViolation(error: unknown): boolean {
  return error instanceof Error && error.message.includes('FOREIGN KEY constraint failed');
}

/** Who performs an operation, on which database, and when (injected for testable timing). */
export interface ContentContext {
  db: D1Database;
  actorId: string;
  now: Date;
}
