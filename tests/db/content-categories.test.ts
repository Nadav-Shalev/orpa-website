import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { CategoryItem } from '@/lib/content/api';
import { listPublished } from '@/server/content/public';

import { article, auditEvents, ContentApi, signedIn } from './content-helpers';
import { createTestDatabase, uid, type TestDatabase } from './helpers';

// Category definitions (global, immediate) vs. article assignments (versioned per locale, public
// only after an explicit publish) — owner correction 4.

let t: TestDatabase;
let api: ContentApi;

beforeAll(async () => {
  t = await createTestDatabase();
  api = new ContentApi(t.db, signedIn());
});

afterAll(async () => {
  await t?.dispose();
});

async function createCategory(overrides: Partial<Record<string, unknown>> = {}) {
  const body = {
    id: crypto.randomUUID(),
    slugHe: `קטגוריה-${crypto
      .randomUUID()
      .replace(/[^0-9]/g, '')
      .slice(0, 12)}`,
    slugEn: uid('category'),
    nameHe: 'דיני משפחה',
    nameEn: 'Family law',
    sortOrder: 1,
    ...overrides,
  };
  const result = await api.post('categories', body);
  return { result, body, item: result.body as unknown as CategoryItem };
}

describe('category definitions', () => {
  it('creates, lists, and updates definitions with audit events', async () => {
    const { result, body, item } = await createCategory();
    expect(result.status).toBe(201);
    expect(item).toMatchObject({
      id: body.id,
      slugEn: body.slugEn,
      nameHe: 'דיני משפחה',
      archived: false,
    });
    expect(((await api.get('categories')).body.items as CategoryItem[]).map((c) => c.id)).toContain(
      body.id,
    );
    const updated = await api.patch(`categories/${body.id}`, {
      nameEn: '  Family Law  ',
      sortOrder: 5,
    });
    expect(updated.body).toMatchObject({ nameEn: 'Family Law', sortOrder: 5 });
    expect((await auditEvents(t.db, body.id)).map((event) => event.action)).toEqual([
      'category.create',
      'category.update',
    ]);
  });

  it('is idempotent by client id and rejects slug collisions and invalid values', async () => {
    const { body } = await createCategory();
    expect((await api.post('categories', body)).status).toBe(200);
    expect((await api.post('categories', { ...body, nameEn: 'Other' })).body).toEqual({
      error: 'idempotency_key_reused',
    });
    const collision = await createCategory({ slugEn: body.slugEn });
    expect(collision.result).toMatchObject({ status: 409, body: { error: 'category_slug_taken' } });
    const invalid = await createCategory({ slugEn: 'Not A Slug', nameHe: '  ' });
    expect(invalid.result.status).toBe(400);
    expect(invalid.result.body.issues).toEqual([
      { path: ['slugEn'], code: 'invalid_slug' },
      { path: ['nameHe'], code: 'required' },
    ]);
    const other = await createCategory();
    expect((await api.patch(`categories/${other.body.id}`, { slugEn: body.slugEn })).body).toEqual({
      error: 'category_slug_taken',
    });
    expect((await api.patch('categories/nope', { nameEn: 'x' })).status).toBe(404);
  });

  it('archives and restores definitions idempotently', async () => {
    const { body } = await createCategory();
    expect((await api.post(`categories/${body.id}/archive`)).body).toEqual({
      archived: true,
      changed: true,
    });
    expect((await api.post(`categories/${body.id}/archive`)).body).toEqual({
      archived: true,
      changed: false,
    });
    expect((await api.post(`categories/${body.id}/unarchive`)).body).toEqual({
      archived: false,
      changed: true,
    });
    expect((await api.post('categories/nope/archive')).status).toBe(404);
  });
});

describe('versioned article assignments', () => {
  async function publishedArticle(locale: 'he' | 'en', categoryIds: string[]) {
    const { documentId, localeId } = await api.createDocument({ locale });
    await api.save(localeId, 0, article({ title: `${locale} ${uid('t')}`, categoryIds }));
    const result = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    if (result.status !== 200) throw new Error(JSON.stringify(result.body));
    return { documentId, localeId };
  }
  const ids = async (locale: 'he' | 'en', categoryId: string) =>
    (await listPublished(t.db, { type: 'article', locale, categoryId })).map(
      (item) => item.documentId,
    );

  it('changes the public category membership only when the locale is published', async () => {
    const a = (await createCategory()).body.id;
    const b = (await createCategory()).body.id;
    const { documentId, localeId } = await publishedArticle('he', [a]);
    expect(await ids('he', a)).toContain(documentId);

    // A draft re-assignment is invisible publicly…
    await api.save(localeId, 1, article({ title: 'moved', categoryIds: [b] }));
    expect(await ids('he', a)).toContain(documentId);
    expect(await ids('he', b)).not.toContain(documentId);
    // …until it is published.
    await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 2 });
    expect(await ids('he', a)).not.toContain(documentId);
    expect(await ids('he', b)).toContain(documentId);
  });

  it('keeps Hebrew and English assignments independent', async () => {
    const a = (await createCategory()).body.id;
    const b = (await createCategory()).body.id;
    const he = await publishedArticle('he', [a]);
    const en = await publishedArticle('en', [b]);
    expect(await ids('he', a)).toContain(he.documentId);
    expect(await ids('en', a)).not.toContain(en.documentId);
    expect(await ids('en', b)).toContain(en.documentId);
  });

  it('hides archived categories and unpublished or archived articles', async () => {
    const a = (await createCategory()).body.id;
    const { documentId, localeId } = await publishedArticle('he', [a]);
    const [item] = (
      await listPublished(t.db, { type: 'article', locale: 'he', categoryId: a })
    ).filter((entry) => entry.documentId === documentId);
    expect(item?.categories.map((category) => category.id)).toEqual([a]);

    await api.post(`categories/${a}/archive`);
    expect(await ids('he', a)).toEqual([]);
    const all = await listPublished(t.db, { type: 'article', locale: 'he' });
    expect(all.find((entry) => entry.documentId === documentId)?.categories).toEqual([]);
    await api.post(`categories/${a}/unarchive`);
    expect(await ids('he', a)).toContain(documentId);

    const live = (await api.draft(localeId)).published?.revisionId ?? '';
    await api.post(`locales/${localeId}/unpublish`, { expectedPublishedRevisionId: live });
    expect(await ids('he', a)).not.toContain(documentId);
    await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    expect(await ids('he', a)).toContain(documentId);
    await api.post(`documents/${documentId}/archive`);
    expect(await ids('he', a)).not.toContain(documentId);
  });

  it('refuses to publish assignments to archived categories', async () => {
    const a = (await createCategory()).body.id;
    await api.post(`categories/${a}/archive`);
    const { localeId } = await api.createDocument();
    await api.save(localeId, 0, article({ categoryIds: [a] }));
    const result = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    expect(result.body).toMatchObject({
      error: 'invalid_content',
      issues: [{ path: ['categoryIds', 0], code: 'unknown_category' }],
    });
  });
});
