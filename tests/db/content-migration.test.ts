import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { queryAll, queryFirst } from '@/server/db/query';
import { checkpointReasons, type DocumentLocaleRow } from '@/server/db/schema';

import {
  CHECK,
  createTestDatabase,
  exec,
  insertDocument,
  insertLocale,
  insertRevision,
  publish,
  uid,
  type TestDatabase,
} from './helpers';

// Migration 0003 (ORPA-004): autosave metadata, version-bound translation approval, immutable
// provenance of published translations, checkpoint reasons, freshness views, and triggers.

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});

afterAll(async () => {
  await t?.dispose();
});

const localeRow = (id: string) =>
  queryFirst<DocumentLocaleRow>(t.db, 'SELECT * FROM document_locales WHERE id = ?', [id]);

/** Hebrew source with published revision H1, English translation linked to it (review required). */
async function translationPair() {
  const documentId = await insertDocument(t.db);
  const he = await insertLocale(t.db, { documentId, locale: 'he' });
  const h1 = await insertRevision(t.db, { localeId: he, number: 1, type: 'published' });
  await publish(t.db, he, h1);
  const en = await insertLocale(t.db, {
    documentId,
    locale: 'en',
    translationStatus: 'ai_draft',
    sourceLocaleId: he,
    sourceRevisionId: h1,
  });
  return { documentId, he, en, h1 };
}

async function insertPublishedTranslation(
  localeId: string,
  number: number,
  provenance: string | null,
) {
  const id = uid('rev');
  await exec(
    t.db,
    `INSERT INTO content_revisions (id, document_locale_id, revision_number, revision_type,
       snapshot_json, draft_version, translation_source_revision_id)
     VALUES (?, ?, ?, 'published', '{}', 0, ?)`,
    id,
    localeId,
    number,
    provenance,
  );
  return id;
}

describe('new columns', () => {
  it('adds nullable autosave, approval, provenance, and checkpoint-reason columns', async () => {
    const localeColumns = await queryAll<{ name: string }>(
      t.db,
      'SELECT name FROM pragma_table_info(?)',
      ['document_locales'],
    );
    expect(localeColumns.map((column) => column.name)).toEqual(
      expect.arrayContaining([
        'draft_saved_at',
        'draft_saved_by',
        'draft_save_id',
        'translation_approved_draft_version',
        'translation_approved_source_revision_id',
        'translation_approved_at',
        'translation_approved_by',
      ]),
    );
    const revisionColumns = await queryAll<{ name: string }>(
      t.db,
      'SELECT name FROM pragma_table_info(?)',
      ['content_revisions'],
    );
    expect(revisionColumns.map((column) => column.name)).toEqual(
      expect.arrayContaining(['translation_source_revision_id', 'checkpoint_reason']),
    );
  });

  it('accepts every checkpoint reason listed in schema.ts and nothing else', async () => {
    const documentId = await insertDocument(t.db);
    const localeId = await insertLocale(t.db, { documentId, locale: 'he' });
    let number = 0;
    for (const reason of checkpointReasons) {
      number += 1;
      await exec(
        t.db,
        `INSERT INTO content_revisions (id, document_locale_id, revision_number, revision_type,
           snapshot_json, draft_version, checkpoint_reason)
         VALUES (?, ?, ?, 'checkpoint', '{}', 0, ?)`,
        uid('rev'),
        localeId,
        number,
        reason,
      );
    }
    await expect(
      exec(
        t.db,
        `INSERT INTO content_revisions (id, document_locale_id, revision_number, revision_type,
           snapshot_json, draft_version, checkpoint_reason)
         VALUES (?, ?, 99, 'checkpoint', '{}', 0, 'other')`,
        uid('rev'),
        localeId,
      ),
    ).rejects.toThrow(CHECK);
  });

  it('rejects a negative approved draft version', async () => {
    const { en } = await translationPair();
    await expect(
      exec(
        t.db,
        'UPDATE document_locales SET translation_approved_draft_version = -1 WHERE id = ?',
        en,
      ),
    ).rejects.toThrow(CHECK);
  });
});

describe('triggers', () => {
  it('rejects a checkpoint reason on published revisions', async () => {
    const documentId = await insertDocument(t.db);
    const localeId = await insertLocale(t.db, { documentId, locale: 'he' });
    await expect(
      exec(
        t.db,
        `INSERT INTO content_revisions (id, document_locale_id, revision_number, revision_type,
           snapshot_json, draft_version, checkpoint_reason)
         VALUES (?, ?, 1, 'published', '{}', 0, 'manual')`,
        uid('rev'),
        localeId,
      ),
    ).rejects.toThrow(/published revisions have no checkpoint_reason/);
  });

  it('keeps the document type immutable', async () => {
    const documentId = await insertDocument(t.db, 'article');
    await expect(
      exec(t.db, "UPDATE documents SET type = 'page' WHERE id = ?", documentId),
    ).rejects.toThrow(/document type is immutable/);
    await exec(t.db, "UPDATE documents SET type = 'article' WHERE id = ?", documentId);
  });

  it('accepts provenance pointing at a published revision of another locale of the document', async () => {
    const { en, h1 } = await translationPair();
    await insertPublishedTranslation(en, 1, h1);
  });

  it('rejects provenance on checkpoints, to checkpoints, to the same locale, or across documents', async () => {
    const { he, en, h1 } = await translationPair();
    const heCheckpoint = await insertRevision(t.db, {
      localeId: he,
      number: 2,
      type: 'checkpoint',
    });
    const other = await translationPair();
    const enRevision = await insertPublishedTranslation(en, 1, h1);

    await expect(
      exec(
        t.db,
        `INSERT INTO content_revisions (id, document_locale_id, revision_number, revision_type,
           snapshot_json, draft_version, translation_source_revision_id)
         VALUES (?, ?, 2, 'checkpoint', '{}', 0, ?)`,
        uid('rev'),
        en,
        h1,
      ),
    ).rejects.toThrow(/invalid translation provenance/);
    await expect(insertPublishedTranslation(en, 3, heCheckpoint)).rejects.toThrow(
      /invalid translation provenance/,
    );
    await expect(insertPublishedTranslation(en, 4, enRevision)).rejects.toThrow(
      /invalid translation provenance/,
    );
    await expect(insertPublishedTranslation(en, 5, other.h1)).rejects.toThrow(
      /invalid translation provenance/,
    );
  });

  it('allows "approved" only for the exact current draft version and a published source', async () => {
    const { he, en, h1 } = await translationPair();
    const approve = (version: number, source: string) =>
      exec(
        t.db,
        `UPDATE document_locales
            SET translation_status = 'approved', translation_approved_draft_version = ?,
                translation_approved_source_revision_id = ?
          WHERE id = ?`,
        version,
        source,
        en,
      );
    await expect(approve(5, h1)).rejects.toThrow(/translation approval must match/);
    const checkpoint = await insertRevision(t.db, { localeId: he, number: 2, type: 'checkpoint' });
    await expect(approve(0, checkpoint)).rejects.toThrow(/translation approval must match/);
    await approve(0, h1);
    expect((await localeRow(en))?.translation_status).toBe('approved');

    // Moving the draft version while keeping 'approved' is impossible…
    await expect(
      exec(t.db, 'UPDATE document_locales SET draft_version = draft_version + 1 WHERE id = ?', en),
    ).rejects.toThrow(/translation approval must match/);
    // …the same statement that changes the draft must reset the status (as the engine does).
    await exec(
      t.db,
      `UPDATE document_locales
          SET draft_version = draft_version + 1,
              translation_status = CASE WHEN translation_status = 'approved' THEN 'ai_draft'
                                        ELSE translation_status END
        WHERE id = ?`,
      en,
    );
    const row = await localeRow(en);
    expect(row).toMatchObject({
      translation_status: 'ai_draft',
      draft_version: 1,
      translation_approved_draft_version: 0,
    });
  });

  it('does not fire for statements that leave approval-relevant columns alone', async () => {
    // Legacy-shaped row (as in ORPA-002 tests): 'approved' without an approval tuple.
    const documentId = await insertDocument(t.db);
    const he = await insertLocale(t.db, { documentId, locale: 'he' });
    const h1 = await insertRevision(t.db, { localeId: he, number: 1, type: 'published' });
    await publish(t.db, he, h1);
    const en = await insertLocale(t.db, {
      documentId,
      locale: 'en',
      translationStatus: 'approved',
      sourceLocaleId: he,
      sourceRevisionId: h1,
    });
    const enRevision = await insertRevision(t.db, { localeId: en, number: 1, type: 'published' });
    await publish(t.db, en, enRevision);
    expect((await localeRow(en))?.published_revision_id).toBe(enRevision);
  });
});

describe('freshness views', () => {
  it('keeps the legacy view and exposes it as draft_translation_freshness', async () => {
    const { en } = await translationPair();
    const legacy = await queryFirst(
      t.db,
      'SELECT * FROM translation_freshness WHERE document_locale_id = ?',
      [en],
    );
    const draft = await queryFirst(
      t.db,
      'SELECT * FROM draft_translation_freshness WHERE document_locale_id = ?',
      [en],
    );
    expect(draft).toEqual(legacy);
  });

  it('computes published freshness from the live revision provenance (H5/E3/H6 scenario)', async () => {
    const { he, en, h1: h5 } = await translationPair();
    const e3 = await insertPublishedTranslation(en, 1, h5);
    await publish(t.db, en, e3);
    const published = () =>
      queryFirst<{ is_outdated: number; published_source_revision_id: string }>(
        t.db,
        'SELECT is_outdated, published_source_revision_id FROM published_translation_freshness WHERE document_locale_id = ?',
        [en],
      );
    expect(await published()).toEqual({ is_outdated: 0, published_source_revision_id: h5 });

    // H6 published → the live English revision E3 is outdated.
    const h6 = await insertRevision(t.db, { localeId: he, number: 2, type: 'published' });
    await publish(t.db, he, h6);
    expect((await published())?.is_outdated).toBe(1);

    // An editor approves a new English draft against H6 — without publishing it.
    await exec(
      t.db,
      `UPDATE document_locales
          SET translation_status = 'approved', translation_source_revision_id = ?,
              translation_approved_draft_version = draft_version,
              translation_approved_source_revision_id = ?
        WHERE id = ?`,
      h6,
      h6,
      en,
    );
    const draft = await queryFirst<{ is_outdated: number }>(
      t.db,
      'SELECT is_outdated FROM draft_translation_freshness WHERE document_locale_id = ?',
      [en],
    );
    expect(draft?.is_outdated).toBe(0);
    // The public translation E3 is still outdated: approval touched draft metadata only.
    expect(await published()).toEqual({ is_outdated: 1, published_source_revision_id: h5 });

    // Publishing E4 with provenance H6 makes the live translation fresh.
    const e4 = await insertPublishedTranslation(en, 2, h6);
    await publish(t.db, en, e4);
    expect(await published()).toEqual({ is_outdated: 0, published_source_revision_id: h6 });
  });

  it('lists only published translation revisions with provenance', async () => {
    const { he, en } = await translationPair();
    expect(
      await queryFirst(
        t.db,
        'SELECT 1 FROM published_translation_freshness WHERE document_locale_id = ?',
        [en],
      ),
    ).toBeNull();
    expect(
      await queryFirst(
        t.db,
        'SELECT 1 FROM published_translation_freshness WHERE document_locale_id = ?',
        [he],
      ),
    ).toBeNull();
  });
});

describe('migration 0003 on an existing database (0001 + 0002 with legacy rows)', () => {
  let legacy: TestDatabase;

  beforeAll(async () => {
    legacy = await createTestDatabase({
      prepare: (wrangler) => {
        wrangler('d1', 'execute', 'DB', '--file=migrations/0001_initial_schema.sql');
        wrangler('d1', 'execute', 'DB', '--file=migrations/0002_auth_foundation.sql');
        wrangler(
          'd1',
          'execute',
          'DB',
          '--command',
          `INSERT INTO documents (id, type) VALUES ('legacy-doc', 'page');
           INSERT INTO document_locales (id, document_id, locale, route_path, draft_json, draft_version)
             VALUES ('legacy-he', 'legacy-doc', 'he', '/he/legacy', '{"title":"x","blocks":[]}', 2);
           INSERT INTO content_revisions (id, document_locale_id, revision_number, revision_type, snapshot_json, draft_version)
             VALUES ('legacy-he-1', 'legacy-he', 1, 'checkpoint', '{}', 1),
                    ('legacy-he-2', 'legacy-he', 2, 'published', '{}', 2);
           UPDATE document_locales SET published_revision_id = 'legacy-he-2' WHERE id = 'legacy-he';
           INSERT INTO document_locales (id, document_id, locale, route_path, translation_status,
               translation_source_locale_id, translation_source_revision_id)
             VALUES ('legacy-en', 'legacy-doc', 'en', '/en/legacy', 'approved', 'legacy-he', 'legacy-he-2');`,
        );
        wrangler('d1', 'execute', 'DB', '--file=migrations/0003_content_engine.sql');
      },
    });
  });

  afterAll(async () => {
    await legacy?.dispose();
  });

  it('keeps existing rows unchanged and leaves the new columns NULL', async () => {
    const he = await queryFirst<DocumentLocaleRow>(
      legacy.db,
      'SELECT * FROM document_locales WHERE id = ?',
      ['legacy-he'],
    );
    expect(he).toMatchObject({
      draft_json: '{"title":"x","blocks":[]}',
      draft_version: 2,
      published_revision_id: 'legacy-he-2',
      draft_saved_at: null,
      draft_save_id: null,
      translation_approved_draft_version: null,
    });
    const revisions = await queryAll<{ id: string; checkpoint_reason: string | null }>(
      legacy.db,
      'SELECT id, checkpoint_reason, translation_source_revision_id FROM content_revisions ORDER BY id',
    );
    expect(revisions).toEqual([
      { id: 'legacy-he-1', checkpoint_reason: null, translation_source_revision_id: null },
      { id: 'legacy-he-2', checkpoint_reason: null, translation_source_revision_id: null },
    ]);
  });

  it('flags legacy approvals and unprovenanced translations in verify.sql terms', async () => {
    const mismatched = await queryAll(
      legacy.db,
      `SELECT id FROM document_locales WHERE translation_status = 'approved'
         AND (translation_approved_draft_version IS NOT draft_version
              OR translation_approved_source_revision_id IS NOT translation_source_revision_id)`,
    );
    expect(mismatched).toEqual([{ id: 'legacy-en' }]);
  });
});
