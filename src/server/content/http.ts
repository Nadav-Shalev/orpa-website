/**
 * HTTP helpers for the content API: JSON body reading (content type, size, syntax), request
 * schema validation, and result → response conversion. Responses use the admin security headers
 * (`Cache-Control: no-store`, `noindex`, anti-framing) from src/server/auth/access.ts.
 */
import type { z } from 'astro/zod';

import { MAX_CONTENT_REQUEST_BYTES } from '@/lib/content/api';
import { zodIssues } from '@/lib/content/schema';
import { jsonResponse } from '@/server/auth/access';

import { fail, ok, type Result } from './result';

/** Reads a JSON body: `application/json` only, at most `MAX_CONTENT_REQUEST_BYTES`. */
export async function readJsonBody(request: Request): Promise<Result<unknown>> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^application\/json(\s*;|$)/i.test(contentType)) return fail(400, 'invalid_request');

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_CONTENT_REQUEST_BYTES) return fail(413, 'payload_too_large');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_CONTENT_REQUEST_BYTES) {
    return fail(413, 'payload_too_large');
  }
  try {
    return ok(JSON.parse(text) as unknown);
  } catch {
    return fail(400, 'invalid_request');
  }
}

/** Validates a request body against its schema (exact keys); issues name locations only. */
export function parseWith<T>(schema: z.ZodType<T>, value: unknown): Result<T> {
  const result = schema.safeParse(value);
  if (!result.success) return fail(400, 'invalid_request', { issues: zodIssues(result.error) });
  return ok(result.data);
}

export function toResponse(result: Result<unknown>, headers?: HeadersInit): Response {
  if (result.ok) return jsonResponse(result.status, result.value as object, { headers });
  const body: Record<string, unknown> = { error: result.error };
  if (result.issues) body.issues = result.issues;
  if (result.current) body.current = result.current;
  return jsonResponse(result.status, body, { headers });
}
