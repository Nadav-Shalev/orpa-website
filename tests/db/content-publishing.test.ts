import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PublishResponse } from '@/lib/content/api';
import { canonicalJson } from '@/lib/content/canonical-json';
import { queryAll, queryFirst } from '@/server/db/query';

import {
  article,
  auditEvents,
  ContentApi,
  page,
  signedIn,
  snapshotContent,
} from './content-helpers';
import { createTestDatabase, exec, uid, type TestDatabase } from './helpers';

// Publishing and unpublishing one locale: atomic, immutable, idempotent, concurrency-safe.

let t: TestDatabase;
let api: ContentApi;

beforeAll(async () => {
  t = await createTestDatabase();
  api = new ContentApi(t.db, signedIn());
});

afterAll(async () => {
  await t?.dispose();
});

async function savedArticle(client = api, title = 'מאמר לפרסום') {
  const created = await client.createDocument();
  await client.save(created.localeId, 0, article({ title }));
  return created;
}

const publishedRevisions = (localeId: string) =>
  queryAll<{ id: string; draft_version: number; snapshot_json: string }>(
    t.db,
    `SELECT id, draft_version, snapshot_json FROM content_revisions
      WHERE document_locale_id = ? AND revision_type = 'published' ORDER BY revision_number`,
    [localeId],
  );

describe('publishing', () => {
  it('copies the stored draft into a new immutable revision and moves only this pointer', async () => {
    const { localeId, documentId } = await savedArticle();
    const en = crypto.randomUUID();
    await api.post(`documents/${documentId}/locales`, { id: en, locale: 'en', slug: uid('en') });
    const result = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    expect(result.status).toBe(200);
    const body = result.body as unknown as PublishResponse;
    expect(body).toMatchObject({
      revisionNumber: 1,
      alreadyPublished: false,
      translationOutdated: false,
    });

    const [revision] = await publishedRevisions(localeId);
    expect(revision?.id).toBe(body.revisionId);
    expect(revision?.snapshot_json).toBe(canonicalJson(article({ title: 'מאמר לפרסום' })));
    const draft = await api.draft(localeId);
    expect(draft).toMatchObject({
      published: { revisionId: body.revisionId, draftVersion: 1 },
      hasUnpublishedChanges: false,
      routeLocked: true,
    });
    expect((await api.draft(en)).published).toBeNull();
    const events = (await auditEvents(t.db, localeId)).filter(
      (event) => event.action === 'document.publish',
    );
    expect(events).toHaveLength(1);
    await expect(
      exec(t.db, "UPDATE content_revisions SET snapshot_json = '{}' WHERE id = ?", body.revisionId),
    ).rejects.toThrow(/immutable/);
  });

  it('is a no-op when the same draft version is published again', async () => {
    const { localeId } = await savedArticle();
    const first = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    const second = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    expect(second.body).toMatchObject({
      revisionId: first.body.revisionId,
      alreadyPublished: true,
    });
    expect(await publishedRevisions(localeId)).toHaveLength(1);
  });

  it('creates exactly one revision for concurrent identical publishes', async () => {
    const { localeId } = await savedArticle();
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        api.as(signedIn()).post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 }),
      ),
    );
    expect(results.map((result) => result.status)).toEqual([200, 200, 200]);
    expect(new Set(results.map((result) => result.body.revisionId)).size).toBe(1);
    expect(await publishedRevisions(localeId)).toHaveLength(1);
    expect(
      (await auditEvents(t.db, localeId)).filter((event) => event.action === 'document.publish'),
    ).toHaveLength(1);
  });

  it('is blocked by an unresolved conflict and publishes nothing', async () => {
    const { localeId } = await savedArticle();
    await api.save(localeId, 1, article({ title: 'newer draft' }));
    const before = await snapshotContent(t.db);
    const stale = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    expect(stale).toMatchObject({
      status: 409,
      body: { error: 'draft_conflict', current: { draftVersion: 2 } },
    });
    expect(await snapshotContent(t.db)).toEqual(before);
  });

  it('never publishes content the editor did not see when racing an autosave', async () => {
    for (let round = 0; round < 3; round += 1) {
      const { localeId } = await savedArticle(api, 'seen');
      const [publishResult, saveResult] = await Promise.all([
        api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 }),
        api.as(signedIn()).save(localeId, 1, article({ title: 'unseen' })),
      ]);
      expect(saveResult.status).toBe(200);
      const revisions = await publishedRevisions(localeId);
      if (publishResult.status === 200) {
        expect(revisions).toHaveLength(1);
        expect(revisions[0]?.draft_version).toBe(1);
        expect(JSON.parse(revisions[0]?.snapshot_json ?? '{}')).toMatchObject({ title: 'seen' });
      } else {
        expect(publishResult.body).toMatchObject({ error: 'draft_conflict' });
        expect(revisions).toHaveLength(0);
      }
    }
  });

  it('is atomic: if any statement fails, no revision exists and the pointer is unchanged', async () => {
    const { localeId } = await savedArticle();
    await exec(
      t.db,
      `CREATE TRIGGER test_fail_publish_audit BEFORE INSERT ON audit_events
       WHEN NEW.action = 'document.publish' BEGIN SELECT RAISE(ABORT, 'audit failure'); END`,
    );
    const before = await snapshotContent(t.db);
    try {
      const result = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
      expect(result).toMatchObject({ status: 500, body: { error: 'server_error' } });
      expect(await snapshotContent(t.db)).toEqual(before);
    } finally {
      await exec(t.db, 'DROP TRIGGER test_fail_publish_audit');
    }
  });

  it('validates content at publish level, including references and the media gate', async () => {
    const { localeId } = await api.createDocument();
    await api.save(localeId, 0, article({ title: '', summary: '' }));
    const empty = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    expect(empty.status).toBe(422);
    expect(empty.body.issues).toEqual(
      expect.arrayContaining([
        { path: ['title'], code: 'required' },
        { path: ['summary'], code: 'required' },
      ]),
    );

    const mediaId = uid('media');
    await exec(
      t.db,
      `INSERT INTO media_assets (id, object_key, mime_type, original_filename, size_bytes)
       VALUES (?, ?, 'image/png', 'x.png', 1)`,
      mediaId,
      `test/${mediaId}.png`,
    );
    const archivedCategory = uid('cat');
    await exec(
      t.db,
      `INSERT INTO categories (id, slug_he, slug_en, name_he, name_en, archived_at)
       VALUES (?, ?, ?, 'א', 'A', '2026-12-01T00:00:00.000Z')`,
      archivedCategory,
      uid('he'),
      uid('en'),
    );
    await api.save(
      localeId,
      1,
      article({ coverImage: { mediaId }, categoryIds: ['missing-category', archivedCategory] }),
    );
    const refs = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 2 });
    expect(refs.status).toBe(422);
    expect(refs.body.issues).toEqual([
      { path: ['coverImage'], code: 'media_unavailable' },
      { path: ['categoryIds', 0], code: 'unknown_category' },
      { path: ['categoryIds', 1], code: 'unknown_category' },
    ]);
    expect(await publishedRevisions(localeId)).toHaveLength(0);
  });

  it('checks practice-area references of page sections', async () => {
    const { localeId } = await api.createDocument({ type: 'page', slug: uid('home') });
    const area = await api.createDocument({ type: 'practice_area' });
    await api.save(
      localeId,
      0,
      page({
        sections: [
          { id: 's', type: 'practiceAreas', documentIds: [area.documentId, 'missing-doc'] },
        ],
      }),
    );
    const result = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    expect(result.body.issues).toEqual([
      { path: ['sections', 0, 'documentIds', 1], code: 'unknown_document' },
    ]);
  });

  it('refuses unknown locales', async () => {
    expect((await api.post('locales/nope/publish', { expectedDraftVersion: 0 })).status).toBe(404);
  });
});

describe('unpublishing', () => {
  it('takes the locale offline only if the expected revision is still live', async () => {
    const { localeId } = await savedArticle();
    const first = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
    const r1 = String(first.body.revisionId);
    await api.save(localeId, 1, article({ title: 'second' }));
    const second = await api
      .as(signedIn())
      .post(`locales/${localeId}/publish`, { expectedDraftVersion: 2 });
    const r2 = String(second.body.revisionId);

    const before = await snapshotContent(t.db);
    const stale = await api.post(`locales/${localeId}/unpublish`, {
      expectedPublishedRevisionId: r1,
    });
    expect(stale).toMatchObject({
      status: 409,
      body: {
        error: 'publication_conflict',
        current: { publishedRevisionId: r2, revisionNumber: 2 },
      },
    });
    expect(await snapshotContent(t.db)).toEqual(before);

    const ok = await api.post(`locales/${localeId}/unpublish`, { expectedPublishedRevisionId: r2 });
    expect(ok.body).toEqual({ changed: true });
    expect((await api.draft(localeId)).published).toBeNull();
    const repeat = await api.post(`locales/${localeId}/unpublish`, {
      expectedPublishedRevisionId: r2,
    });
    expect(repeat.body).toEqual({ changed: false });
    const actions = (await auditEvents(t.db, localeId)).map((event) => event.action);
    expect(actions.filter((action) => action === 'document.unpublish')).toHaveLength(1);
    expect(await publishedRevisions(localeId)).toHaveLength(2);
  });

  it('never cancels a newer publication when publish and unpublish race', async () => {
    for (let round = 0; round < 3; round += 1) {
      const { localeId } = await savedArticle();
      const first = await api.post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 });
      await api.save(localeId, 1, article({ title: `round ${round}` }));
      const [publishResult, unpublishResult] = await Promise.all([
        api.as(signedIn()).post(`locales/${localeId}/publish`, { expectedDraftVersion: 2 }),
        api.as(signedIn()).post(`locales/${localeId}/unpublish`, {
          expectedPublishedRevisionId: String(first.body.revisionId),
        }),
      ]);
      expect(publishResult.status).toBe(200);
      expect([200, 409]).toContain(unpublishResult.status);
      const live = await queryFirst<{ published_revision_id: string | null }>(
        t.db,
        'SELECT published_revision_id FROM document_locales WHERE id = ?',
        [localeId],
      );
      expect(live?.published_revision_id).toBe(publishResult.body.revisionId);
    }
  });
});
