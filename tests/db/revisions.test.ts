import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { queryAll, queryFirst } from '@/server/db/query';
import type { ContentRevisionRow } from '@/server/db/schema';

import {
  createTestDatabase,
  exec,
  FOREIGN_KEY,
  insertDocument,
  insertLocale,
  insertRevision,
  publish,
  uid,
  type TestDatabase,
} from './helpers';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});

afterAll(async () => {
  await t?.dispose();
});

async function newLocale(locale = 'he') {
  const documentId = await insertDocument(t.db);
  const localeId = await insertLocale(t.db, { documentId, locale });
  return { documentId, localeId };
}

const revisionsOf = (localeId: string) =>
  queryAll<ContentRevisionRow>(
    t.db,
    'SELECT * FROM content_revisions WHERE document_locale_id = ? ORDER BY revision_number',
    [localeId],
  );

describe('immutable revision snapshots', () => {
  it('stores the snapshot JSON exactly as written', async () => {
    const { localeId } = await newLocale();
    const snapshot = '{"title":"כותרת","blocks":[{"type":"paragraph","text":"טקסט"}]}';
    const id = await insertRevision(t.db, {
      localeId,
      number: 1,
      type: 'published',
      snapshotJson: snapshot,
    });
    const row = await queryFirst<ContentRevisionRow>(
      t.db,
      'SELECT * FROM content_revisions WHERE id = ?',
      [id],
    );
    expect(row?.snapshot_json).toBe(snapshot);
    expect(row?.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('rejects any UPDATE of a revision', async () => {
    const { localeId } = await newLocale();
    const id = await insertRevision(t.db, { localeId, number: 1, type: 'checkpoint' });
    await expect(
      exec(t.db, `UPDATE content_revisions SET snapshot_json = '{"x":1}' WHERE id = ?`, id),
    ).rejects.toThrow(/immutable/);
    await expect(
      exec(t.db, "UPDATE content_revisions SET revision_type = 'published' WHERE id = ?", id),
    ).rejects.toThrow(/immutable/);
  });

  it('never deletes a published revision', async () => {
    const { localeId } = await newLocale();
    const id = await insertRevision(t.db, { localeId, number: 1, type: 'published' });
    await expect(exec(t.db, 'DELETE FROM content_revisions WHERE id = ?', id)).rejects.toThrow(
      /published revisions cannot be deleted/,
    );
  });

  it('allows pruning an unreferenced checkpoint', async () => {
    const { localeId } = await newLocale();
    const id = await insertRevision(t.db, { localeId, number: 1, type: 'checkpoint' });
    await exec(t.db, 'DELETE FROM content_revisions WHERE id = ?', id);
    expect(await revisionsOf(localeId)).toEqual([]);
  });
});

describe('publication', () => {
  it('requires the published pointer to reference a published revision', async () => {
    const { localeId } = await newLocale();
    const checkpoint = await insertRevision(t.db, { localeId, number: 1, type: 'checkpoint' });
    await expect(publish(t.db, localeId, checkpoint)).rejects.toThrow(
      /must reference a published revision/,
    );
  });

  it('publishes each language independently', async () => {
    const documentId = await insertDocument(t.db);
    const he = await insertLocale(t.db, { documentId, locale: 'he' });
    const en = await insertLocale(t.db, { documentId, locale: 'en' });
    const heRevision = await insertRevision(t.db, { localeId: he, number: 1, type: 'published' });
    await publish(t.db, he, heRevision);

    const pointers = () =>
      queryAll<{ locale: string; published_revision_id: string | null }>(
        t.db,
        'SELECT locale, published_revision_id FROM document_locales WHERE document_id = ? ORDER BY locale',
        [documentId],
      );
    expect(await pointers()).toEqual([
      { locale: 'en', published_revision_id: null },
      { locale: 'he', published_revision_id: heRevision },
    ]);

    const enRevision = await insertRevision(t.db, { localeId: en, number: 1, type: 'published' });
    await publish(t.db, en, enRevision);
    expect(await pointers()).toEqual([
      { locale: 'en', published_revision_id: enRevision },
      { locale: 'he', published_revision_id: heRevision },
    ]);
  });

  it('keeps the previous published revision when a new one is published', async () => {
    const { localeId } = await newLocale();
    const first = await insertRevision(t.db, { localeId, number: 1, type: 'published' });
    await publish(t.db, localeId, first);
    const second = await insertRevision(t.db, { localeId, number: 2, type: 'published' });
    await publish(t.db, localeId, second);
    expect((await revisionsOf(localeId)).map((row) => row.id)).toEqual([first, second]);
  });
});

describe('autosave and restore', () => {
  it('supports compare-and-increment draft saves (optimistic concurrency)', async () => {
    const { localeId } = await newLocale();
    const save = (expectedVersion: number, draft: string) =>
      exec(
        t.db,
        `UPDATE document_locales SET draft_json = ?, draft_version = draft_version + 1
          WHERE id = ? AND draft_version = ?`,
        draft,
        localeId,
        expectedVersion,
      );
    expect((await save(0, '{"title":"v1"}')).meta.changes).toBe(1);
    expect((await save(0, '{"title":"stale"}')).meta.changes).toBe(0);
    const row = await queryFirst<{ draft_json: string; draft_version: number }>(
      t.db,
      'SELECT draft_json, draft_version FROM document_locales WHERE id = ?',
      [localeId],
    );
    expect(row).toEqual({ draft_json: '{"title":"v1"}', draft_version: 1 });
  });

  it('restores an old revision without changing or losing history', async () => {
    const { localeId } = await newLocale();
    const published = await insertRevision(t.db, {
      localeId,
      number: 1,
      type: 'published',
      snapshotJson: '{"title":"A"}',
    });
    await insertRevision(t.db, {
      localeId,
      number: 2,
      type: 'checkpoint',
      snapshotJson: '{"title":"B"}',
    });
    const before = await revisionsOf(localeId);

    // Restore = copy the old snapshot into the draft + record a checkpoint pointing back to it.
    await exec(
      t.db,
      `UPDATE document_locales SET draft_json = ?, draft_version = draft_version + 1 WHERE id = ?`,
      '{"title":"A"}',
      localeId,
    );
    await insertRevision(t.db, {
      localeId,
      number: 3,
      type: 'checkpoint',
      snapshotJson: '{"title":"A"}',
      draftVersion: 1,
      restoredFromId: published,
    });

    const after = await revisionsOf(localeId);
    expect(after.slice(0, 2)).toEqual(before);
    expect(after[2]).toMatchObject({ restored_from_revision_id: published, revision_number: 3 });
  });

  it('does not let a checkpoint that a restore points to be pruned', async () => {
    const { localeId } = await newLocale();
    const source = await insertRevision(t.db, { localeId, number: 1, type: 'checkpoint' });
    await insertRevision(t.db, {
      localeId,
      number: 2,
      type: 'checkpoint',
      restoredFromId: source,
    });
    await expect(exec(t.db, 'DELETE FROM content_revisions WHERE id = ?', source)).rejects.toThrow(
      FOREIGN_KEY,
    );
  });
});

describe('soft delete (archive and restore)', () => {
  it('archives and unarchives without touching locales or revisions', async () => {
    const { documentId, localeId } = await newLocale();
    const revision = await insertRevision(t.db, { localeId, number: 1, type: 'published' });
    await publish(t.db, localeId, revision);

    await exec(
      t.db,
      "UPDATE documents SET archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), archived_by = ? WHERE id = ?",
      'admin-1',
      documentId,
    );
    const archived = await queryFirst<{ archived_at: string | null; archived_by: string | null }>(
      t.db,
      'SELECT archived_at, archived_by FROM documents WHERE id = ?',
      [documentId],
    );
    expect(archived?.archived_at).toBeTruthy();
    expect(archived?.archived_by).toBe('admin-1');

    await exec(
      t.db,
      'UPDATE documents SET archived_at = NULL, archived_by = NULL WHERE id = ?',
      documentId,
    );
    const locale = await queryFirst<{ published_revision_id: string }>(
      t.db,
      'SELECT published_revision_id FROM document_locales WHERE id = ?',
      [localeId],
    );
    expect(locale?.published_revision_id).toBe(revision);
    expect(await revisionsOf(localeId)).toHaveLength(1);
  });

  it('blocks hard-deleting a document that still has locales', async () => {
    const { documentId } = await newLocale();
    await expect(exec(t.db, 'DELETE FROM documents WHERE id = ?', documentId)).rejects.toThrow(
      FOREIGN_KEY,
    );
  });
});

describe('audit trail', () => {
  it('is append-only', async () => {
    const id = uid('audit');
    await exec(
      t.db,
      `INSERT INTO audit_events (id, actor_id, action, entity_type, entity_id)
       VALUES (?, NULL, 'document.archive', 'document', 'doc-1')`,
      id,
    );
    await expect(
      exec(t.db, "UPDATE audit_events SET action = 'document.restore' WHERE id = ?", id),
    ).rejects.toThrow(/append-only/);
    await expect(exec(t.db, 'DELETE FROM audit_events WHERE id = ?', id)).rejects.toThrow(
      /append-only/,
    );
  });
});
