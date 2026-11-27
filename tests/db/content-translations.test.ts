import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DraftResponse, RevisionSummary } from '@/lib/content/api';
import { canonicalJson } from '@/lib/content/canonical-json';
import { getPublishedByRoute } from '@/server/content/public';
import { queryAll, queryFirst } from '@/server/db/query';
import { applyTranslationDraft } from '@/server/content/translations';

import {
  article,
  auditEvents,
  ContentApi,
  localeRow,
  signedIn,
  snapshotContent,
} from './content-helpers';
import { createTestDatabase, exec, uid, type TestDatabase } from './helpers';

// Translation review bound to an exact draft version; public freshness from the immutable
// provenance of the published translation revision (owner corrections 1 and 2, 2026-11-27).

let t: TestDatabase;
let api: ContentApi;

beforeAll(async () => {
  t = await createTestDatabase();
  api = new ContentApi(t.db, signedIn());
});

afterAll(async () => {
  await t?.dispose();
});

async function publishHebrew(he: string, title: string): Promise<string> {
  const draft = await api.draft(he);
  await api.save(he, draft.draftVersion, article({ title }));
  const result = await api.post(`locales/${he}/publish`, {
    expectedDraftVersion: draft.draftVersion + 1,
  });
  if (result.status !== 200) throw new Error(JSON.stringify(result.body));
  return String(result.body.revisionId);
}

/** Hebrew article published as H1, plus an English translation started from it (copy). */
async function translatedArticle() {
  const { documentId, localeId: he } = await api.createDocument();
  const h1 = await publishHebrew(he, 'מקור 1');
  const en = crypto.randomUUID();
  const created = await api.post(`documents/${documentId}/locales`, {
    id: en,
    locale: 'en',
    slug: uid('en'),
    translation: { sourceLocale: 'he', mode: 'copy' },
  });
  if (created.status !== 201) throw new Error(JSON.stringify(created.body));
  return { documentId, he, en, h1 };
}

const approve = (en: string, expectedDraftVersion: number, sourceRevisionId: string) =>
  api.post(`locales/${en}/translation/approve`, { expectedDraftVersion, sourceRevisionId });
const publish = (
  localeId: string,
  expectedDraftVersion: number,
  allowOutdatedTranslation?: boolean,
) =>
  api.post(`locales/${localeId}/publish`, {
    expectedDraftVersion,
    ...(allowOutdatedTranslation === undefined ? {} : { allowOutdatedTranslation }),
  });
const translation = async (en: string) => (await api.draft(en)).translation;

describe('starting a translation', () => {
  it('copies the published source and requires review', async () => {
    const { en, h1 } = await translatedArticle();
    const draft = await api.draft(en);
    expect(draft.content).toMatchObject({ title: 'מקור 1' });
    expect(draft.translation).toEqual({
      sourceLocale: 'he',
      draftSourceRevisionId: h1,
      draftSourceIsCurrent: true,
      review: {
        state: 'required',
        approvedDraftVersion: null,
        approvedSourceRevisionId: null,
        approvedAt: null,
        approvedBy: null,
      },
      published: null,
    });
    expect(JSON.stringify(draft)).not.toContain('ai_draft');
  });

  it('cannot be published before review', async () => {
    const { en } = await translatedArticle();
    const before = await snapshotContent(t.db);
    expect((await publish(en, 0)).body).toEqual({ error: 'translation_review_required' });
    expect(await snapshotContent(t.db)).toEqual(before);
  });
});

describe('version-bound approval', () => {
  it('approves the exact draft version, idempotently, and audits it once', async () => {
    const { en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'Source 1' }));
    expect((await approve(en, 0, h1)).body).toMatchObject({
      error: 'draft_conflict',
      current: { draftVersion: 1 },
    });
    const result = await approve(en, 1, h1);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      changed: true,
      translation: {
        review: { state: 'approved', approvedDraftVersion: 1, approvedSourceRevisionId: h1 },
      },
    });
    expect((await approve(en, 1, h1)).body).toMatchObject({ changed: false });
    expect(
      (await auditEvents(t.db, en)).filter((event) => event.action === 'translation.approve'),
    ).toHaveLength(1);
  });

  it('refuses approval against a source revision that is not the current published one', async () => {
    const { he, en, h1 } = await translatedArticle();
    const h2 = await publishHebrew(he, 'מקור 2');
    const result = await approve(en, 0, h1);
    expect(result.body).toEqual({
      error: 'source_changed',
      current: { sourcePublishedRevisionId: h2 },
    });
    expect((await approve(en, 0, h2)).status).toBe(200);
  });

  it('requires a new approval after any edit, leaving the live translation unchanged', async () => {
    const { en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'Reviewed English' }));
    await approve(en, 1, h1);
    const first = await publish(en, 1);
    expect(first.status).toBe(200);
    const e1 = String(first.body.revisionId);
    expect((await translation(en))?.published).toEqual({ sourceRevisionId: h1, isOutdated: false });

    await api.save(en, 1, article({ title: 'Unreviewed edit' }));
    expect((await translation(en))?.review).toMatchObject({
      state: 'required',
      approvedDraftVersion: 1,
    });
    const blocked = await publish(en, 2);
    expect(blocked.body).toEqual({ error: 'translation_review_required' });
    const live = await queryFirst<{ published_revision_id: string; snapshot_json: string }>(
      t.db,
      `SELECT dl.published_revision_id, r.snapshot_json FROM document_locales AS dl
         JOIN content_revisions AS r ON r.id = dl.published_revision_id WHERE dl.id = ?`,
      [en],
    );
    expect(live).toEqual({
      published_revision_id: e1,
      snapshot_json: canonicalJson(article({ title: 'Reviewed English' })),
    });

    await approve(en, 2, h1);
    const second = await publish(en, 2);
    expect(second.status).toBe(200);
    expect(second.body.revisionId).not.toBe(e1);
  });

  it('never publishes unreviewed content when approval and autosave race', async () => {
    for (let round = 0; round < 3; round += 1) {
      const { en, h1 } = await translatedArticle();
      const [approval, save] = await Promise.all([
        approve(en, 0, h1),
        api.as(signedIn()).save(en, 0, article({ title: `edit ${round}` })),
      ]);
      expect(save.status).toBe(200);
      expect([200, 409]).toContain(approval.status);
      // Whatever the order, version 1 (the edit) was never approved.
      expect((await publish(en, 1)).body).toEqual({ error: 'translation_review_required' });
    }
  });

  it('fails closed for legacy rows marked approved without an approval record', async () => {
    const { documentId, localeId: he } = await api.createDocument();
    const h1 = await publishHebrew(he, 'מקור');
    const en = uid('legacy');
    await exec(
      t.db,
      `INSERT INTO document_locales (id, document_id, locale, route_path, draft_json, translation_status,
         translation_source_locale_id, translation_source_revision_id)
       VALUES (?, ?, 'en', ?, ?, 'approved', ?, ?)`,
      en,
      documentId,
      `/en/articles/${uid('l')}`,
      canonicalJson(article({ title: 'Legacy' })),
      he,
      h1,
    );
    expect((await translation(en))?.review.state).toBe('required');
    expect((await publish(en, 0)).body).toEqual({ error: 'translation_review_required' });
  });
});

describe('published translation freshness (immutable provenance)', () => {
  it('keeps the live translation outdated until the newly approved draft is published (H5/E3/H6)', async () => {
    const { he, en, h1: h5 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'English for H5' }));
    await approve(en, 1, h5);
    const e3 = String((await publish(en, 1)).body.revisionId);
    expect((await translation(en))?.published).toEqual({ sourceRevisionId: h5, isOutdated: false });

    const h6 = await publishHebrew(he, 'מקור 6');
    expect((await translation(en))?.published).toEqual({ sourceRevisionId: h5, isOutdated: true });
    expect((await translation(en))?.draftSourceIsCurrent).toBe(false);

    // The editor prepares and approves a new English draft based on H6 — not published.
    await api.save(en, 1, article({ title: 'English for H6' }));
    const approved = await approve(en, 2, h6);
    expect(approved.status).toBe(200);
    const info = await translation(en);
    expect(info?.draftSourceIsCurrent).toBe(true);
    expect(info?.review.state).toBe('approved');
    expect(info?.published).toEqual({ sourceRevisionId: h5, isOutdated: true });
    const view = await queryFirst<{ is_outdated: number; published_source_revision_id: string }>(
      t.db,
      'SELECT is_outdated, published_source_revision_id FROM published_translation_freshness WHERE document_locale_id = ?',
      [en],
    );
    expect(view).toEqual({ is_outdated: 1, published_source_revision_id: h5 });
    expect((await api.draft(en)).published?.revisionId).toBe(e3);

    const e4 = await publish(en, 2);
    expect(e4.body).toMatchObject({ translationOutdated: false });
    expect((await translation(en))?.published).toEqual({ sourceRevisionId: h6, isOutdated: false });
  });

  it('re-approval without content change, then publishing, records the new source', async () => {
    const { he, en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'Stable English' }));
    await approve(en, 1, h1);
    const first = await publish(en, 1);
    const h2 = await publishHebrew(he, 'מקור 2 (ללא שינוי באנגלית)');
    expect((await approve(en, 1, h2)).body).toMatchObject({ changed: true });
    const second = await publish(en, 1);
    expect(second.body).toMatchObject({ alreadyPublished: false, translationOutdated: false });
    expect(second.body.revisionId).not.toBe(first.body.revisionId);
    expect((await translation(en))?.published).toEqual({ sourceRevisionId: h2, isOutdated: false });
  });

  it('requires explicit acknowledgement to publish a translation approved against a superseded source', async () => {
    const { he, en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'English' }));
    await approve(en, 1, h1);
    const h2 = await publishHebrew(he, 'מקור 2');
    const before = await snapshotContent(t.db);
    const refused = await publish(en, 1);
    expect(refused.body).toEqual({
      error: 'translation_outdated',
      current: { approvedSourceRevisionId: h1, sourcePublishedRevisionId: h2 },
    });
    expect(await snapshotContent(t.db)).toEqual(before);
    const acknowledged = await publish(en, 1, true);
    expect(acknowledged.body).toMatchObject({ translationOutdated: true });
    expect((await translation(en))?.published).toEqual({ sourceRevisionId: h1, isOutdated: true });
  });

  it('does not mark translations outdated when the source republishes an unchanged draft', async () => {
    const { he, en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'English' }));
    await approve(en, 1, h1);
    await publish(en, 1);
    const heDraft = await api.draft(he);
    const repeat = await publish(he, heDraft.draftVersion);
    expect(repeat.body).toMatchObject({ alreadyPublished: true, revisionId: h1 });
    expect((await translation(en))?.published?.isOutdated).toBe(false);
  });
});

describe('unpublishing the source of a published translation', () => {
  const unpublish = (localeId: string, expectedPublishedRevisionId: string) =>
    api.post(`locales/${localeId}/unpublish`, { expectedPublishedRevisionId });
  const freshness = (en: string) =>
    queryFirst<{ is_outdated: number; published_source_revision_id: string }>(
      t.db,
      'SELECT is_outdated, published_source_revision_id FROM published_translation_freshness WHERE document_locale_id = ?',
      [en],
    );

  it('takes only the source offline, keeps the English publication, and reports it outdated', async () => {
    const { he, en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'English for H1' }));
    await approve(en, 1, h1);
    const e1 = String((await publish(en, 1)).body.revisionId);
    const heRoute = (await api.draft(he)).routePath;
    const enRoute = (await api.draft(en)).routePath;
    expect(await getPublishedByRoute(t.db, heRoute)).not.toBeNull();
    expect(await getPublishedByRoute(t.db, enRoute)).not.toBeNull();
    const enBefore = await localeRow(t.db, en);
    const approvalBefore = (await translation(en))?.review;
    const revisionsBefore = await queryAll(
      t.db,
      'SELECT * FROM content_revisions WHERE document_locale_id IN (?, ?) ORDER BY id',
      [he, en],
    );

    expect((await unpublish(he, h1)).body).toEqual({ changed: true });

    // The Hebrew source is no longer public; the English page still is, unchanged.
    expect(await getPublishedByRoute(t.db, heRoute)).toBeNull();
    const live = await getPublishedByRoute(t.db, enRoute);
    expect(live?.revisionId).toBe(e1);
    expect(live?.content).toMatchObject({ title: 'English for H1' });
    expect(live?.routes).toEqual({ en: enRoute });

    // English locale row (draft, approval, publication) and every revision are untouched.
    expect(await localeRow(t.db, en)).toEqual(enBefore);
    expect((await translation(en))?.review).toEqual(approvalBefore);
    expect(
      await queryAll(
        t.db,
        'SELECT * FROM content_revisions WHERE document_locale_id IN (?, ?) ORDER BY id',
        [he, en],
      ),
    ).toEqual(revisionsBefore);
    expect((await api.draft(he)).published).toBeNull();
    expect((await api.draft(en)).published?.revisionId).toBe(e1);

    // Freshness contract: the published English revision derives from H1, which is no longer
    // the source's published revision, so it is reported outdated (view and API agree).
    expect(await freshness(en)).toEqual({ is_outdated: 1, published_source_revision_id: h1 });
    expect((await translation(en))?.published).toEqual({ sourceRevisionId: h1, isOutdated: true });
    expect((await translation(en))?.draftSourceIsCurrent).toBe(false);
  });

  it('republishing the source with a new immutable revision keeps the old provenance outdated until English is re-approved and republished', async () => {
    const { he, en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'English for H1' }));
    await approve(en, 1, h1);
    const e1 = String((await publish(en, 1)).body.revisionId);
    await unpublish(he, h1);

    const heDraft = await api.draft(he);
    const republished = await publish(he, heDraft.draftVersion);
    expect(republished.status).toBe(200);
    expect(republished.body).toMatchObject({ alreadyPublished: false });
    const h2 = String(republished.body.revisionId);
    expect(h2).not.toBe(h1);
    // The earlier published revision is immutable and still there.
    const old = await queryFirst<{ revision_type: string; snapshot_json: string }>(
      t.db,
      'SELECT revision_type, snapshot_json FROM content_revisions WHERE id = ?',
      [h1],
    );
    expect(old?.revision_type).toBe('published');
    expect(await getPublishedByRoute(t.db, heDraft.routePath)).toMatchObject({ revisionId: h2 });

    // Id-based freshness: the live English revision still derives from H1, not H2.
    expect(await freshness(en)).toEqual({ is_outdated: 1, published_source_revision_id: h1 });
    expect((await api.draft(en)).published?.revisionId).toBe(e1);

    // Re-approving against H2 and republishing English makes it fresh again (new revision E2).
    expect((await approve(en, 1, h2)).status).toBe(200);
    const e2 = await publish(en, 1);
    expect(e2.body).toMatchObject({ alreadyPublished: false, translationOutdated: false });
    expect(e2.body.revisionId).not.toBe(e1);
    expect(await freshness(en)).toEqual({ is_outdated: 0, published_source_revision_id: h2 });
  });

  it('refuses a stale unpublish of the source and leaves everything unchanged', async () => {
    const { he, en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'English' }));
    await approve(en, 1, h1);
    await publish(en, 1);
    const h2 = await publishHebrew(he, 'מקור 2');
    const before = await snapshotContent(t.db);
    const stale = await unpublish(he, h1);
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ error: 'publication_conflict' });
    expect(await snapshotContent(t.db)).toEqual(before);
    expect((await api.draft(he)).published?.revisionId).toBe(h2);
  });
});

describe('detaching and restoring', () => {
  it('turns a translation into an original; live provenance stays until replaced', async () => {
    const { en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'English' }));
    await approve(en, 1, h1);
    await publish(en, 1);
    const result = await api.post(`locales/${en}/translation/detach`);
    expect(result.body).toEqual({ translation: null, changed: true });
    expect((await api.draft(en)).translation).toBeNull();
    expect((await api.post(`locales/${en}/translation/detach`)).body).toEqual({
      translation: null,
      changed: false,
    });
    const view = await queryFirst(
      t.db,
      'SELECT 1 FROM published_translation_freshness WHERE document_locale_id = ?',
      [en],
    );
    expect(view).not.toBeNull();
    // As an original it publishes without review and without provenance.
    await api.save(en, 1, article({ title: 'Independent English' }));
    expect((await publish(en, 2)).status).toBe(200);
    expect(
      await queryFirst(
        t.db,
        'SELECT 1 FROM published_translation_freshness WHERE document_locale_id = ?',
        [en],
      ),
    ).toBeNull();
  });

  it('restoring a published translation revision brings back its source and requires review', async () => {
    const { he, en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'English 1' }));
    await approve(en, 1, h1);
    const e1 = String((await publish(en, 1)).body.revisionId);
    const h2 = await publishHebrew(he, 'מקור 2');
    await api.save(en, 1, article({ title: 'English 2' }));
    await approve(en, 2, h2);
    const restored = await api.post(`locales/${en}/revisions/${e1}/restore`, {
      expectedDraftVersion: 2,
      requestId: crypto.randomUUID(),
    });
    expect(restored.status).toBe(200);
    const info = await translation(en);
    expect(info).toMatchObject({
      draftSourceRevisionId: h1,
      draftSourceIsCurrent: false,
      review: { state: 'required' },
    });
  });

  it('refuses translation actions on original locales and unknown locales', async () => {
    const { localeId } = await api.createDocument();
    expect((await approve(localeId, 0, 'x')).body).toEqual({ error: 'not_translation' });
    expect(
      (
        await api.post('locales/nope/translation/approve', {
          expectedDraftVersion: 0,
          sourceRevisionId: 'x',
        })
      ).status,
    ).toBe(404);
    expect((await api.post('locales/nope/translation/detach')).status).toBe(404);
  });
});

describe('future provider hook (applyTranslationDraft)', () => {
  it('replaces the draft on request, preserves manual edits in a checkpoint, and requires review', async () => {
    const { en, h1 } = await translatedArticle();
    await api.save(en, 0, article({ title: 'Manual human edit' }));
    await approve(en, 1, h1);
    const ctx = { db: t.db, actorId: 'test-translator', now: api.clock.now };
    const requestId = crypto.randomUUID();
    const machine = article({ title: 'Machine translation' });
    const result = await applyTranslationDraft(ctx, {
      localeId: en,
      expectedDraftVersion: 1,
      requestId,
      content: machine,
      sourceRevisionId: h1,
    });
    expect(result).toMatchObject({ ok: true, value: { draftVersion: 2, replayed: false } });
    const draft: DraftResponse = await api.draft(en);
    expect(draft.content).toMatchObject({ title: 'Machine translation' });
    expect(draft.translation?.review.state).toBe('required');
    expect(draft.published).toBeNull();
    const checkpoints = (await api.get(`locales/${en}/revisions?type=checkpoint`)).body
      .items as RevisionSummary[];
    const safety = checkpoints.find((item) => item.reason === 'before_translation');
    expect(safety?.draftVersion).toBe(1);
    const saved = await api.get(`locales/${en}/revisions/${safety?.id}`);
    expect(saved.body.content).toMatchObject({ title: 'Manual human edit' });

    const replay = await applyTranslationDraft(ctx, {
      localeId: en,
      expectedDraftVersion: 1,
      requestId,
      content: machine,
      sourceRevisionId: h1,
    });
    expect(replay).toMatchObject({ ok: true, value: { replayed: true } });
    const stale = await applyTranslationDraft(ctx, {
      localeId: en,
      expectedDraftVersion: 1,
      requestId: crypto.randomUUID(),
      content: machine,
      sourceRevisionId: h1,
    });
    expect(stale).toMatchObject({ ok: false, error: 'draft_conflict' });
    const invalid = await applyTranslationDraft(ctx, {
      localeId: en,
      expectedDraftVersion: 2,
      requestId: crypto.randomUUID(),
      content: { title: 1 },
      sourceRevisionId: h1,
    });
    expect(invalid).toMatchObject({ ok: false, error: 'invalid_content' });
  });
});
