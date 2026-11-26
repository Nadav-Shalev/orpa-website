import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { queryFirst } from '@/server/db/query';
import type { DocumentLocaleRow } from '@/server/db/schema';

import {
  createTestDatabase,
  exec,
  FOREIGN_KEY,
  insertDocument,
  insertLocale,
  insertRevision,
  publish,
  type TestDatabase,
} from './helpers';

// A translation is outdated when the source locale's *published* revision is no longer the
// revision it was made from — not when someone edits or autosaves the source draft.

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});

afterAll(async () => {
  await t?.dispose();
});

const freshness = (localeId: string) =>
  queryFirst<{ is_outdated: number; source_published_revision_id: string | null }>(
    t.db,
    'SELECT is_outdated, source_published_revision_id FROM translation_freshness WHERE document_locale_id = ?',
    [localeId],
  );

const localeRow = (localeId: string) =>
  queryFirst<DocumentLocaleRow>(t.db, 'SELECT * FROM document_locales WHERE id = ?', [localeId]);

/** Hebrew source published as P1; English approved translation of P1, itself published. */
async function publishedPair() {
  const documentId = await insertDocument(t.db);
  const he = await insertLocale(t.db, { documentId, locale: 'he', draftJson: '{"title":"א"}' });
  const p1 = await insertRevision(t.db, {
    localeId: he,
    number: 1,
    type: 'published',
    snapshotJson: '{"title":"א"}',
  });
  await publish(t.db, he, p1);

  const en = await insertLocale(t.db, {
    documentId,
    locale: 'en',
    draftJson: '{"title":"A"}',
    translationStatus: 'approved',
    sourceLocaleId: he,
    sourceRevisionId: p1,
  });
  const enRevision = await insertRevision(t.db, {
    localeId: en,
    number: 1,
    type: 'published',
    snapshotJson: '{"title":"A"}',
  });
  await publish(t.db, en, enRevision);
  return { he, en, p1 };
}

describe('translation_freshness', () => {
  it('is current right after the translation of the published source', async () => {
    const { en, p1 } = await publishedPair();
    expect(await freshness(en)).toEqual({ is_outdated: 0, source_published_revision_id: p1 });
  });

  it('stays current while the source draft is autosaved', async () => {
    const { he, en } = await publishedPair();
    for (let version = 0; version < 3; version += 1) {
      await exec(
        t.db,
        `UPDATE document_locales SET draft_json = ?, draft_version = draft_version + 1
          WHERE id = ? AND draft_version = ?`,
        `{"title":"draft ${version}"}`,
        he,
        version,
      );
    }
    expect((await freshness(en))?.is_outdated).toBe(0);
  });

  it('stays current when a source recovery checkpoint is recorded', async () => {
    const { he, en } = await publishedPair();
    await insertRevision(t.db, { localeId: he, number: 2, type: 'checkpoint' });
    expect((await freshness(en))?.is_outdated).toBe(0);
  });

  it('becomes outdated when the source publishes a new revision — without touching the translation', async () => {
    const { he, en } = await publishedPair();
    const before = await localeRow(en);

    const p2 = await insertRevision(t.db, {
      localeId: he,
      number: 2,
      type: 'published',
      snapshotJson: '{"title":"ב"}',
    });
    await publish(t.db, he, p2);

    expect(await freshness(en)).toEqual({ is_outdated: 1, source_published_revision_id: p2 });
    // Nothing is overwritten, re-translated, or published automatically.
    expect(await localeRow(en)).toEqual(before);
  });

  it('is current again once the translation is re-approved against the new revision', async () => {
    const { he, en } = await publishedPair();
    const p2 = await insertRevision(t.db, { localeId: he, number: 2, type: 'published' });
    await publish(t.db, he, p2);
    await exec(
      t.db,
      'UPDATE document_locales SET translation_source_revision_id = ? WHERE id = ?',
      p2,
      en,
    );
    expect((await freshness(en))?.is_outdated).toBe(0);
  });

  it('treats a translation made from an unpublished source draft as outdated', async () => {
    const documentId = await insertDocument(t.db);
    const he = await insertLocale(t.db, { documentId, locale: 'he' });
    const checkpoint = await insertRevision(t.db, { localeId: he, number: 1, type: 'checkpoint' });
    const en = await insertLocale(t.db, {
      documentId,
      locale: 'en',
      translationStatus: 'ai_draft',
      sourceLocaleId: he,
      sourceRevisionId: checkpoint,
    });
    expect(await freshness(en)).toEqual({ is_outdated: 1, source_published_revision_id: null });
  });

  it('lists translations only, never original-language rows', async () => {
    const { he } = await publishedPair();
    expect(await freshness(he)).toBeNull();
  });

  it('keeps the source revision of a translation from being pruned', async () => {
    const documentId = await insertDocument(t.db);
    const he = await insertLocale(t.db, { documentId, locale: 'he' });
    const checkpoint = await insertRevision(t.db, { localeId: he, number: 1, type: 'checkpoint' });
    await insertLocale(t.db, {
      documentId,
      locale: 'en',
      translationStatus: 'ai_draft',
      sourceLocaleId: he,
      sourceRevisionId: checkpoint,
    });
    await expect(
      exec(t.db, 'DELETE FROM content_revisions WHERE id = ?', checkpoint),
    ).rejects.toThrow(FOREIGN_KEY);
  });
});
