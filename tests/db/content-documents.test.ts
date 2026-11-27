import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DocumentDetail, DocumentSummary, DraftResponse } from '@/lib/content/api';
import { emptyContent } from '@/lib/content/schema';

import { auditEvents, ContentApi, signedIn, snapshotContent } from './content-helpers';
import { createTestDatabase, exec, uid, type TestDatabase } from './helpers';

let t: TestDatabase;
let api: ContentApi;

beforeAll(async () => {
  t = await createTestDatabase();
  api = new ContentApi(t.db, signedIn());
});

afterAll(async () => {
  await t?.dispose();
});

const newId = () => crypto.randomUUID();

describe('creating documents', () => {
  it('creates a document with one Hebrew locale, an empty draft, and an audit event', async () => {
    const slug = uid('family-law');
    const id = newId();
    const result = await api.post('documents', { id, type: 'article', locale: 'he', slug });
    expect(result.status).toBe(201);
    const document = result.body as unknown as DocumentDetail;
    expect(document).toMatchObject({ id, type: 'article', archivedAt: null, lastArchive: null });
    expect(document.locales).toHaveLength(1);
    expect(document.locales[0]).toMatchObject({
      locale: 'he',
      routePath: `/he/articles/${slug}`,
      draftVersion: 0,
      published: null,
      routeLocked: false,
      translation: null,
    });
    expect(result.headers.get('cache-control')).toBe('no-store');

    const draft = await api.draft(document.locales[0]?.id ?? '');
    expect(draft.content).toEqual(emptyContent('article'));
    const events = await auditEvents(t.db, id);
    expect(events.map((event) => event.action)).toEqual(['document.create']);
    expect(events[0]?.actor_id).toBe(api.auth?.kind === 'authenticated' ? api.auth.user.id : '');
  });

  it('builds typed routes and accepts Hebrew slugs', async () => {
    const { document } = await api.createDocument({ type: 'practice_area', slug: 'ירושה' });
    expect(document.locales[0]?.routePath).toBe('/he/practice-areas/ירושה');
    const pageResult = await api.createDocument({
      type: 'page',
      locale: 'en',
      slug: uid('contact'),
    });
    expect(pageResult.document.locales[0]?.routePath).toMatch(/^\/en\/contact-/);
  });

  it('rejects invalid slugs and routes owned by prerendered pages', async () => {
    const create = (type: string, locale: string, slug: string) =>
      api.post('documents', { id: newId(), type, locale, slug });
    expect((await create('article', 'he', 'Bad Slug')).body).toEqual({ error: 'invalid_route' });
    expect((await create('article', 'he', '')).status).toBe(422);
    expect((await create('page', 'he', 'articles')).status).toBe(422);
    expect((await create('page', 'he', '')).body).toEqual({ error: 'route_reserved' });
    expect((await create('page', 'en', 'about')).body).toEqual({ error: 'route_reserved' });
  });

  it('rejects a route that is already taken', async () => {
    const slug = uid('taken');
    await api.createDocument({ slug });
    const before = await snapshotContent(t.db);
    const result = await api.post('documents', {
      id: newId(),
      type: 'article',
      locale: 'he',
      slug,
    });
    expect(result).toMatchObject({ status: 409, body: { error: 'route_taken' } });
    expect(await snapshotContent(t.db)).toEqual(before);
  });

  it('is idempotent by client id and rejects reuse of the id for something else', async () => {
    const id = newId();
    const body = { id, type: 'article', locale: 'he', slug: uid('retry') };
    expect((await api.post('documents', body)).status).toBe(201);
    const retry = await api.post('documents', body);
    expect(retry.status).toBe(200);
    expect((retry.body as unknown as DocumentDetail).id).toBe(id);
    expect(await auditEvents(t.db, id)).toHaveLength(1);
    const reuse = await api.post('documents', { ...body, slug: uid('other') });
    expect(reuse).toMatchObject({ status: 422, body: { error: 'idempotency_key_reused' } });
  });
});

describe('creating locales', () => {
  it('adds an independent English locale', async () => {
    const { documentId, localeId: heId } = await api.createDocument({
      type: 'page',
      slug: uid('p'),
    });
    const enId = newId();
    const result = await api.post(`documents/${documentId}/locales`, {
      id: enId,
      locale: 'en',
      slug: uid('page-en'),
    });
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({
      id: enId,
      locale: 'en',
      draftVersion: 0,
      translation: null,
    });
    const document = (await api.get(`documents/${documentId}`)).body as unknown as DocumentDetail;
    expect(document.locales.map((locale) => locale.id).sort()).toEqual([heId, enId].sort());
    // Idempotent retry; a second English locale is refused.
    const body = {
      id: enId,
      locale: 'en',
      slug: (result.body as unknown as DraftResponse).routePath.split('/').pop(),
    };
    expect((await api.post(`documents/${documentId}/locales`, body)).status).toBe(200);
    const duplicate = await api.post(`documents/${documentId}/locales`, {
      id: newId(),
      locale: 'en',
      slug: uid('x'),
    });
    expect(duplicate.body).toEqual({ error: 'locale_exists' });
  });

  it('starts a translation only from a published source', async () => {
    const { documentId } = await api.createDocument();
    const result = await api.post(`documents/${documentId}/locales`, {
      id: newId(),
      locale: 'en',
      slug: uid('t'),
      translation: { sourceLocale: 'he', mode: 'copy' },
    });
    expect(result).toMatchObject({ status: 409, body: { error: 'source_not_published' } });
    const self = await api.post(`documents/${documentId}/locales`, {
      id: newId(),
      locale: 'he',
      slug: uid('t'),
      translation: { sourceLocale: 'he', mode: 'blank' },
    });
    expect(self.status).toBe(400);
  });

  it('refuses new locales on archived documents and unknown documents', async () => {
    const { documentId } = await api.createDocument();
    await exec(
      t.db,
      "UPDATE documents SET archived_at = '2026-12-01T00:00:00.000Z' WHERE id = ?",
      documentId,
    );
    const archived = await api.post(`documents/${documentId}/locales`, {
      id: newId(),
      locale: 'en',
      slug: uid('a'),
    });
    expect(archived.body).toEqual({ error: 'document_archived' });
    const missing = await api.post('documents/does-not-exist/locales', {
      id: newId(),
      locale: 'en',
      slug: uid('a'),
    });
    expect(missing).toMatchObject({ status: 404, body: { error: 'not_found' } });
  });
});

describe('reading and listing', () => {
  it('returns 404 for unknown documents and locales', async () => {
    expect((await api.get('documents/nope')).status).toBe(404);
    expect((await api.get('locales/nope')).status).toBe(404);
  });

  it('filters by type, archive state, locale, and title, with keyset pagination', async () => {
    const tag = uid('list');
    const created: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      api.clock.advance(1);
      const { documentId, localeId } = await api.createDocument({
        type: 'practice_area',
        slug: uid('pa'),
      });
      await exec(
        t.db,
        `UPDATE document_locales SET draft_json = json_set(draft_json, '$.title', ?) WHERE id = ?`,
        `${tag} כותרת ${index}`,
        localeId,
      );
      created.push(documentId);
    }
    const page1 = await api.get(
      `documents?type=practice_area&q=${encodeURIComponent(tag)}&limit=2`,
    );
    expect(page1.status).toBe(200);
    const first = page1.body as unknown as { items: DocumentSummary[]; nextCursor: string };
    expect(first.items.map((item) => item.id)).toEqual([created[2], created[1]]);
    expect(first.items[0]?.locales[0]?.title).toBe(`${tag} כותרת 2`);
    const page2 = await api.get(
      `documents?type=practice_area&q=${encodeURIComponent(tag)}&limit=2&cursor=${first.nextCursor}`,
    );
    const second = page2.body as unknown as { items: DocumentSummary[]; nextCursor: string | null };
    expect(second.items.map((item) => item.id)).toEqual([created[0]]);
    expect(second.nextCursor).toBeNull();

    await exec(
      t.db,
      "UPDATE documents SET archived_at = '2026-12-02T00:00:00.000Z' WHERE id = ?",
      created[0] ?? '',
    );
    const active = await api.get(`documents?q=${encodeURIComponent(tag)}`);
    expect((active.body.items as DocumentSummary[]).map((item) => item.id)).not.toContain(
      created[0],
    );
    const archivedOnly = await api.get(`documents?archived=true&q=${encodeURIComponent(tag)}`);
    expect((archivedOnly.body.items as DocumentSummary[]).map((item) => item.id)).toEqual([
      created[0],
    ]);
    const english = await api.get(`documents?locale=en&q=${encodeURIComponent(tag)}`);
    expect(english.body.items).toEqual([]);
  });

  it('treats LIKE wildcards in the search text literally', async () => {
    const result = await api.get(`documents?q=${encodeURIComponent('%')}`);
    expect(result.status).toBe(200);
    expect(result.body.items).toEqual([]);
  });

  it('rejects invalid list parameters', async () => {
    for (const query of [
      'type=blog',
      'archived=maybe',
      'locale=fr',
      'limit=0',
      'limit=101',
      'limit=x',
      'cursor=@@@',
      `q=${'x'.repeat(101)}`,
    ]) {
      expect((await api.get(`documents?${query}`)).status, query).toBe(400);
    }
  });
});
