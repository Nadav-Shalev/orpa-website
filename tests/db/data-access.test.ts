import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findDocumentLocaleByRoute } from '@/server/db/documents';
import { toJson, type JsonObject } from '@/server/db/json';
import { queryAll, queryFirst } from '@/server/db/query';
import { handleHealthCheck } from '@/server/health';

import {
  createTestDatabase,
  insertDocument,
  insertLocale,
  uid,
  type TestDatabase,
} from './helpers';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
});

afterAll(async () => {
  await t?.dispose();
});

describe('findDocumentLocaleByRoute (development seed)', () => {
  it('returns the Hebrew draft with its JSON parsed', async () => {
    const page = await findDocumentLocaleByRoute(t.db, '/he/about');
    expect(page).toMatchObject({
      id: 'dev-loc-about-he',
      documentId: 'dev-doc-about',
      documentType: 'page',
      locale: 'he',
      routePath: '/he/about',
      draftVersion: 2,
      publishedRevisionId: 'dev-rev-about-he-2',
      translationStatus: 'original',
      archivedAt: null,
    });
    // Schema-version-1 page content (development seed, ORPA-004).
    expect(page?.draft).toEqual({
      schemaVersion: 1,
      title: 'אודות (דוגמה)',
      seo: {},
      sections: [
        {
          id: 'dev-sec-about-1',
          type: 'richText',
          body: {
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'תוכן לדוגמה בלבד.' }] },
            ],
          },
        },
      ],
    });
  });

  it('returns the English translation with its status', async () => {
    const page = await findDocumentLocaleByRoute(t.db, '/en/about');
    expect(page).toMatchObject({ locale: 'en', translationStatus: 'approved' });
  });

  it('reports archived documents', async () => {
    const page = await findDocumentLocaleByRoute(t.db, '/he/practice-areas/sample');
    expect(page?.archivedAt).toBe('2026-11-20T09:00:00.000Z');
  });

  it('returns null for unknown routes, and treats SQL in the input as plain data', async () => {
    expect(await findDocumentLocaleByRoute(t.db, '/he/does-not-exist')).toBeNull();
    expect(await findDocumentLocaleByRoute(t.db, "/he/about' OR '1'='1")).toBeNull();
  });
});

describe('JSON content round trip', () => {
  it('stores and reads nested JSON with Hebrew, emoji, numbers, booleans, and nulls', async () => {
    const draft: JsonObject = {
      title: 'דיני משפחה — מדריך',
      tags: ['גירושין', 'ירושה'],
      meta: { featured: true, order: 3, ratio: 0.75, image: null },
      blocks: [{ type: 'heading', level: 2, text: 'שאלות נפוצות ✅' }],
    };
    const routePath = `/he/${uid('json')}`;
    await insertLocale(t.db, {
      documentId: await insertDocument(t.db, 'article'),
      locale: 'he',
      routePath,
      draftJson: toJson(draft),
    });
    expect((await findDocumentLocaleByRoute(t.db, routePath))?.draft).toEqual(draft);

    const extracted = await queryFirst<{ title: string; featured: number }>(
      t.db,
      `SELECT json_extract(draft_json, '$.title') AS title,
              json_extract(draft_json, '$.meta.featured') AS featured
         FROM document_locales WHERE route_path = ?`,
      [routePath],
    );
    expect(extracted).toEqual({ title: draft.title, featured: 1 });
  });
});

describe('query helpers', () => {
  it('bind parameters and return typed rows', async () => {
    const rows = await queryAll<{ route_path: string }>(
      t.db,
      'SELECT route_path FROM document_locales WHERE locale = ? AND document_id = ? ORDER BY route_path',
      ['en', 'dev-doc-about'],
    );
    expect(rows).toEqual([{ route_path: '/en/about' }]);
    expect(await queryFirst(t.db, 'SELECT 1 FROM documents WHERE id = ?', ['nope'])).toBeNull();
  });
});

describe('handleHealthCheck with a real local D1 binding', () => {
  it('answers 200', async () => {
    const response = await handleHealthCheck({ DB: t.db });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', database: 'ok' });
  });
});
