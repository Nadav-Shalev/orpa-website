import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DocumentDetail, RevisionSummary } from '@/lib/content/api';
import { queryAll } from '@/server/db/query';

import { article, auditEvents, ContentApi, signedIn, snapshotContent } from './content-helpers';
import { createTestDatabase, uid, type TestDatabase } from './helpers';

// Archiving / unarchiving documents and protecting published routes.

let t: TestDatabase;
let api: ContentApi;

beforeAll(async () => {
  t = await createTestDatabase();
  api = new ContentApi(t.db, signedIn());
});

afterAll(async () => {
  await t?.dispose();
});

/** A document with Hebrew and English locales, both saved and published. */
async function publishedPair() {
  const { documentId, localeId: he } = await api.createDocument();
  const en = crypto.randomUUID();
  await api.post(`documents/${documentId}/locales`, { id: en, locale: 'en', slug: uid('en') });
  await api.save(he, 0, article({ title: 'עברית' }));
  await api.save(en, 0, article({ title: 'English' }));
  const hePublished = await api.post(`locales/${he}/publish`, { expectedDraftVersion: 1 });
  const enPublished = await api.post(`locales/${en}/publish`, { expectedDraftVersion: 1 });
  return {
    documentId,
    he,
    en,
    heRevision: String(hePublished.body.revisionId),
    enRevision: String(enPublished.body.revisionId),
  };
}

describe('archiving', () => {
  it('removes every locale from publication, keeps history, and records what was live', async () => {
    const { documentId, he, en, heRevision, enRevision } = await publishedPair();
    const historyBefore = await queryAll(
      t.db,
      'SELECT * FROM content_revisions WHERE document_locale_id IN (?, ?) ORDER BY id',
      [he, en],
    );
    const result = await api.post(`documents/${documentId}/archive`);
    expect(result.body).toEqual({ archived: true, changed: true });
    expect((await api.draft(he)).published).toBeNull();
    expect((await api.draft(en)).published).toBeNull();
    expect(
      await queryAll(
        t.db,
        'SELECT * FROM content_revisions WHERE document_locale_id IN (?, ?) ORDER BY id',
        [he, en],
      ),
    ).toEqual(historyBefore);
    const [event] = (await auditEvents(t.db, documentId)).filter(
      (e) => e.action === 'document.archive',
    );
    expect(JSON.parse(event?.metadata_json ?? '{}')).toEqual({
      liveRevisions: { he: heRevision, en: enRevision },
    });
    expect((await api.post(`documents/${documentId}/archive`)).body).toEqual({
      archived: true,
      changed: false,
    });
  });

  it('refuses every write while archived but still allows reading', async () => {
    const { documentId, he } = await publishedPair();
    await api.post(`documents/${documentId}/archive`);
    const before = await snapshotContent(t.db);
    const revisions = (await api.get(`locales/${he}/revisions`)).body.items as RevisionSummary[];
    const attempts = [
      await api.save(he, 1, article({ title: 'x' })),
      await api.post(`locales/${he}/publish`, { expectedDraftVersion: 1 }),
      await api.post(`locales/${he}/checkpoints`, { expectedDraftVersion: 1 }),
      await api.post(`locales/${he}/revisions/${revisions[0]?.id}/restore`, {
        expectedDraftVersion: 1,
        requestId: crypto.randomUUID(),
      }),
    ];
    for (const attempt of attempts)
      expect(attempt.body).toMatchObject({ error: 'document_archived' });
    expect(await snapshotContent(t.db)).toEqual(before);
    expect((await api.get(`documents/${documentId}`)).status).toBe(200);
  });

  it('unarchives without republishing anything', async () => {
    const { documentId, he, en, heRevision } = await publishedPair();
    await api.post(`documents/${documentId}/archive`);
    const result = await api.post(`documents/${documentId}/unarchive`);
    expect(result.body).toEqual({ archived: false, changed: true });
    expect((await api.draft(he)).published).toBeNull();
    expect((await api.draft(en)).published).toBeNull();
    expect((await api.post(`documents/${documentId}/unarchive`)).body).toEqual({
      archived: false,
      changed: false,
    });

    const document = (await api.get(`documents/${documentId}`)).body as unknown as DocumentDetail;
    expect(document.archivedAt).toBeNull();
    expect(document.lastArchive?.liveRevisions.he).toBe(heRevision);
    const history = (await api.get(`locales/${he}/revisions?type=published`)).body
      .items as RevisionSummary[];
    expect(history.find((revision) => revision.id === heRevision)).toMatchObject({
      wasLiveAtLastArchive: true,
      isLive: false,
    });
  });

  it('lets an editor deliberately bring back the previously live revision (restore, then publish)', async () => {
    const { documentId, he, heRevision } = await publishedPair();
    await api.post(`documents/${documentId}/archive`);
    await api.post(`documents/${documentId}/unarchive`);
    // The draft moved on after the last publication.
    await api.save(he, 1, article({ title: 'unreviewed change' }));
    const restore = await api.post(`locales/${he}/revisions/${heRevision}/restore`, {
      expectedDraftVersion: 2,
      requestId: crypto.randomUUID(),
    });
    expect(restore.body).toMatchObject({ draftVersion: 3 });
    // Still offline until an explicit publish.
    expect((await api.draft(he)).published).toBeNull();
    const republish = await api.post(`locales/${he}/publish`, { expectedDraftVersion: 3 });
    expect(republish.status).toBe(200);
    expect(republish.body.revisionId).not.toBe(heRevision);
    const contents = await queryAll<{ id: string; snapshot_json: string }>(
      t.db,
      'SELECT id, snapshot_json FROM content_revisions WHERE id IN (?, ?)',
      [heRevision, String(republish.body.revisionId)],
    );
    expect(contents[0]?.snapshot_json).toBe(contents[1]?.snapshot_json);
    // The intermediate draft is preserved in a checkpoint.
    const checkpoints = (await api.get(`locales/${he}/revisions?type=checkpoint`)).body
      .items as RevisionSummary[];
    expect(checkpoints.map((item) => item.reason)).toEqual(
      expect.arrayContaining(['before_restore', 'restore']),
    );
  });

  it('answers 404 for unknown documents', async () => {
    expect((await api.post('documents/nope/archive')).status).toBe(404);
    expect((await api.post('documents/nope/unarchive')).status).toBe(404);
  });
});

describe('route changes', () => {
  it('changes the route of a never-published locale with optimistic concurrency', async () => {
    const { localeId, document } = await api.createDocument();
    const original = document.locales[0]?.routePath ?? '';
    const slug = uid('renamed');
    const result = await api.patch(`locales/${localeId}/route`, {
      slug,
      expectedRoutePath: original,
    });
    expect(result.body).toEqual({ routePath: `/he/articles/${slug}`, changed: true });
    // A retry of the same change is a no-op; a stale edit is a conflict.
    expect(
      (await api.patch(`locales/${localeId}/route`, { slug, expectedRoutePath: original })).body,
    ).toEqual({
      routePath: `/he/articles/${slug}`,
      changed: false,
    });
    const before = await snapshotContent(t.db);
    const stale = await api.patch(`locales/${localeId}/route`, {
      slug: uid('other'),
      expectedRoutePath: original,
    });
    expect(stale.body).toEqual({
      error: 'route_conflict',
      current: { routePath: `/he/articles/${slug}` },
    });
    expect(await snapshotContent(t.db)).toEqual(before);
    const events = (await auditEvents(t.db, localeId)).filter(
      (e) => e.action === 'document_locale.route_change',
    );
    expect(events.map((e) => JSON.parse(e.metadata_json))).toEqual([
      { from: original, to: `/he/articles/${slug}` },
    ]);
  });

  it('lets exactly one of two concurrent route edits win', async () => {
    const { localeId, document } = await api.createDocument();
    const original = document.locales[0]?.routePath ?? '';
    const results = await Promise.all([
      api
        .as(signedIn())
        .patch(`locales/${localeId}/route`, { slug: uid('a'), expectedRoutePath: original }),
      api
        .as(signedIn())
        .patch(`locales/${localeId}/route`, { slug: uid('b'), expectedRoutePath: original }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)?.body.error).toBe('route_conflict');
  });

  it('locks the route permanently once the locale has been published', async () => {
    const { documentId, he } = await publishedPair();
    const route = (await api.draft(he)).routePath;
    const attempt = () =>
      api.patch(`locales/${he}/route`, { slug: uid('new'), expectedRoutePath: route });
    expect((await attempt()).body).toEqual({ error: 'route_locked' });
    const live = (await api.draft(he)).published?.revisionId ?? '';
    await api.post(`locales/${he}/unpublish`, { expectedPublishedRevisionId: live });
    expect((await attempt()).body).toEqual({ error: 'route_locked' });
    await api.post(`documents/${documentId}/archive`);
    await api.post(`documents/${documentId}/unarchive`);
    expect((await attempt()).body).toEqual({ error: 'route_locked' });
    expect((await api.draft(he)).routeLocked).toBe(true);
  });

  it('never moves the route of a locale that is being published at the same time', async () => {
    const { localeId, document } = await api.createDocument();
    await api.save(localeId, 0, article());
    const original = document.locales[0]?.routePath ?? '';
    const slug = uid('race');
    const [publishResult, routeResult] = await Promise.all([
      api.as(signedIn()).post(`locales/${localeId}/publish`, { expectedDraftVersion: 1 }),
      api.as(signedIn()).patch(`locales/${localeId}/route`, { slug, expectedRoutePath: original }),
    ]);
    expect(publishResult.status).toBe(200);
    const final = (await api.draft(localeId)).routePath;
    if (routeResult.status === 200) expect(final).toBe(`/he/articles/${slug}`);
    else {
      expect(routeResult.body.error).toBe('route_locked');
      expect(final).toBe(original);
    }
  });

  it('rejects invalid, reserved, and taken routes, and archived documents', async () => {
    const { localeId, document, documentId } = await api.createDocument({
      type: 'page',
      slug: uid('p'),
    });
    const route = document.locales[0]?.routePath ?? '';
    expect(
      (await api.patch(`locales/${localeId}/route`, { slug: 'Bad', expectedRoutePath: route }))
        .status,
    ).toBe(422);
    expect(
      (await api.patch(`locales/${localeId}/route`, { slug: 'about', expectedRoutePath: route }))
        .body,
    ).toEqual({
      error: 'route_reserved',
    });
    const other = await api.createDocument({ type: 'page', slug: uid('taken') });
    const takenSlug = (other.document.locales[0]?.routePath ?? '').split('/').pop();
    expect(
      (await api.patch(`locales/${localeId}/route`, { slug: takenSlug, expectedRoutePath: route }))
        .body,
    ).toEqual({
      error: 'route_taken',
    });
    await api.post(`documents/${documentId}/archive`);
    expect(
      (await api.patch(`locales/${localeId}/route`, { slug: uid('z'), expectedRoutePath: route }))
        .body,
    ).toEqual({
      error: 'document_archived',
    });
  });
});
