import type { DocumentDetail, DraftResponse } from '@/lib/content/api';
import type { DocumentType } from '@/lib/content/document-types';
import type { RichTextDoc } from '@/lib/content/rich-text';
import type { ArticleContent, PageContent } from '@/lib/content/schema';
import { queryAll, queryFirst } from '@/server/db/query';
import { permissionsOf, type Role } from '@/server/auth/roles';
import type { AuthState } from '@/server/auth/session';
import { handleContentRequest } from '@/server/content/handler';

import { authEnv, type AuthEnv } from './auth-helpers';
import { uid } from './helpers';

/** A fully authenticated session state as the middleware would resolve it (role from D1). */
export function signedIn(role: Role = 'editor', id = uid(`user-${role}`)): AuthState {
  return {
    kind: 'authenticated',
    user: { id, name: `Test ${role}`, email: `${id}@example.test`, role },
    permissions: permissionsOf(role),
  };
}

/** Controllable time for the 15-minute checkpoint rule. */
export class Clock {
  constructor(public now = new Date('2026-12-01T09:00:00.000Z')) {}

  advance(minutes: number): Date {
    this.now = new Date(this.now.getTime() + minutes * 60_000);
    return this.now;
  }
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
}

/** Calls the content API handler like the browser would (same origin, JSON), against real D1. */
export class ContentApi {
  readonly env: AuthEnv;

  constructor(
    db: D1Database,
    /** Explicit (no default): `undefined` means "no session". */
    readonly auth: AuthState | undefined,
    readonly clock = new Clock(),
    env?: AuthEnv,
  ) {
    this.env = env ?? authEnv(db);
  }

  get db(): D1Database {
    return this.env.DB;
  }

  as(auth: AuthState | undefined): ContentApi {
    return new ContentApi(this.env.DB, auth, this.clock, this.env);
  }

  async call(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<ApiResult> {
    const response = await handleContentRequest(
      new Request(`${this.env.BETTER_AUTH_URL}/api/admin/content/${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          origin: this.env.BETTER_AUTH_URL,
          ...headers,
        },
        body:
          body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      }),
      this.auth,
      this.env,
      { now: this.clock.now },
    );
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
      headers: response.headers,
    };
  }

  get(path: string) {
    return this.call('GET', path);
  }
  post(path: string, body: unknown = {}) {
    return this.call('POST', path, body);
  }
  put(path: string, body: unknown) {
    return this.call('PUT', path, body);
  }
  patch(path: string, body: unknown) {
    return this.call('PATCH', path, body);
  }

  /** Creates a document with one locale; returns the document and that locale's id. */
  async createDocument(
    input: { type?: DocumentType; locale?: 'he' | 'en'; slug?: string } = {},
  ): Promise<{ document: DocumentDetail; localeId: string; documentId: string }> {
    const result = await this.post('documents', {
      id: crypto.randomUUID(),
      type: input.type ?? 'article',
      locale: input.locale ?? 'he',
      slug: input.slug ?? uid('slug'),
    });
    if (result.status !== 201) throw new Error(`create failed: ${JSON.stringify(result.body)}`);
    const document = result.body as unknown as DocumentDetail;
    const localeId = document.locales[0]?.id ?? '';
    return { document, localeId, documentId: document.id };
  }

  async draft(localeId: string): Promise<DraftResponse> {
    const result = await this.get(`locales/${localeId}`);
    if (result.status !== 200) throw new Error(`draft failed: ${JSON.stringify(result.body)}`);
    return result.body as unknown as DraftResponse;
  }

  save(localeId: string, baseVersion: number, content: unknown, saveId = crypto.randomUUID()) {
    return this.put(`locales/${localeId}/draft`, { baseVersion, saveId, content });
  }
}

export const doc = (...texts: string[]): RichTextDoc => ({
  type: 'doc',
  content: texts.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
});

export function article(overrides: Partial<ArticleContent> = {}): ArticleContent {
  return {
    schemaVersion: 1,
    title: 'מאמר בדיני משפחה',
    summary: 'תקציר המאמר',
    body: doc('גוף המאמר'),
    categoryIds: [],
    seo: {},
    ...overrides,
  };
}

export function page(overrides: Partial<PageContent> = {}): PageContent {
  return {
    schemaVersion: 1,
    title: 'עמוד',
    seo: {},
    sections: [{ id: 'sec-1', type: 'richText', body: doc('תוכן') }],
    ...overrides,
  };
}

/** Snapshot of every content table, to prove that a failed operation changed nothing. */
export async function snapshotContent(db: D1Database) {
  return {
    documents: await queryAll(db, 'SELECT * FROM documents ORDER BY id'),
    locales: await queryAll(db, 'SELECT * FROM document_locales ORDER BY id'),
    revisions: await queryAll(db, 'SELECT * FROM content_revisions ORDER BY id'),
    categories: await queryAll(db, 'SELECT * FROM categories ORDER BY id'),
    audit: await queryAll(db, 'SELECT * FROM audit_events ORDER BY id'),
  };
}

export function auditEvents(db: D1Database, entityId: string) {
  return queryAll<{ action: string; actor_id: string; metadata_json: string }>(
    db,
    'SELECT action, actor_id, metadata_json FROM audit_events WHERE entity_id = ? ORDER BY occurred_at, rowid',
    [entityId],
  );
}

export function localeRow(db: D1Database, localeId: string) {
  return queryFirst<Record<string, unknown>>(db, 'SELECT * FROM document_locales WHERE id = ?', [
    localeId,
  ]);
}
