import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { canonicalJson } from '@/lib/content/canonical-json';
import { queryAll, queryFirst } from '@/server/db/query';
import { CHECKPOINT_RETENTION, revisionReferences } from '@/server/content/revisions';

import {
  article,
  auditEvents,
  ContentApi,
  doc,
  localeRow,
  signedIn,
  snapshotContent,
} from './content-helpers';
import {
  createTestDatabase,
  exec,
  insertRevision,
  publish,
  uid,
  type TestDatabase,
} from './helpers';

// Autosave: compare-and-set on draft_version, idempotent retries by saveId, automatic
// checkpoints, retention. docs/ORPA-004_PLAN.md §6 and §7.

let t: TestDatabase;
let api: ContentApi;

beforeAll(async () => {
  t = await createTestDatabase();
  api = new ContentApi(t.db, signedIn());
});

afterAll(async () => {
  await t?.dispose();
});

const checkpoints = (localeId: string) =>
  queryAll<{
    revision_number: number;
    draft_version: number;
    checkpoint_reason: string;
    snapshot_json: string;
  }>(
    t.db,
    `SELECT revision_number, draft_version, checkpoint_reason, snapshot_json FROM content_revisions
      WHERE document_locale_id = ? AND revision_type = 'checkpoint' ORDER BY revision_number`,
    [localeId],
  );

describe('saving drafts', () => {
  it('saves at the expected version and reports the new version', async () => {
    const { localeId } = await api.createDocument();
    const content = article({ title: 'כותרת ראשונה' });
    const result = await api.save(localeId, 0, content);
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      draftVersion: 1,
      savedAt: api.clock.now.toISOString(),
      replayed: false,
      checkpointCreated: false,
    });
    const draft = await api.draft(localeId);
    expect(draft).toMatchObject({ draftVersion: 1, published: null, hasUnpublishedChanges: true });
    expect(draft.content).toEqual(content);
    expect(draft.draftSavedBy?.id).toBe(api.auth?.kind === 'authenticated' ? api.auth.user.id : '');
    expect((await localeRow(t.db, localeId))?.draft_json).toBe(canonicalJson(content));
  });

  it('rejects invalid content with locations only (content is never echoed)', async () => {
    const { localeId } = await api.createDocument();
    const marker = `secret-${uid('m')}`;
    const result = await api.save(localeId, 0, { ...article({ title: marker }), extra: marker });
    expect(result.status).toBe(422);
    expect(result.body).toEqual({
      error: 'invalid_content',
      issues: [{ path: ['extra'], code: 'unrecognized_key' }],
    });
    expect(JSON.stringify(result.body)).not.toContain(marker);
    expect((await api.draft(localeId)).draftVersion).toBe(0);
  });

  it('never overwrites a newer version: stale saves get a structured conflict', async () => {
    const { localeId } = await api.createDocument();
    await api.save(localeId, 0, article({ title: 'v1' }));
    const before = await snapshotContent(t.db);
    const stale = await api.save(localeId, 0, article({ title: 'stale' }));
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      error: 'draft_conflict',
      current: { draftVersion: 1, savedAt: expect.any(String) as string },
    });
    expect(await snapshotContent(t.db)).toEqual(before);
  });

  it('answers 404 for an unknown locale', async () => {
    expect((await api.save('no-such-locale', 0, article())).status).toBe(404);
  });
});

describe('idempotent retries', () => {
  it('replays a save whose response was lost, without writing again', async () => {
    const { localeId } = await api.createDocument();
    const saveId = crypto.randomUUID();
    const content = article({ title: 'lost response' });
    expect((await api.save(localeId, 0, content, saveId)).status).toBe(200);
    const before = await snapshotContent(t.db);
    const retry = await api.save(localeId, 0, content, saveId);
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ draftVersion: 1, replayed: true, checkpointCreated: false });
    expect(await snapshotContent(t.db)).toEqual(before);
  });

  it('a retry after a newer save gets a conflict: it neither overwrites nor claims success', async () => {
    const { localeId } = await api.createDocument();
    const saveId = crypto.randomUUID();
    await api.save(localeId, 0, article({ title: 'tab A' }), saveId);
    const other = api.as(signedIn('editor'));
    expect((await other.save(localeId, 1, article({ title: 'tab B' }))).status).toBe(200);
    const retry = await api.save(localeId, 0, article({ title: 'tab A' }), saveId);
    expect(retry).toMatchObject({
      status: 409,
      body: { error: 'draft_conflict', current: { draftVersion: 2 } },
    });
    expect(((await api.draft(localeId)).content as { title: string }).title).toBe('tab B');
  });

  it('rejects reuse of a saveId with different content or a different base', async () => {
    const { localeId } = await api.createDocument();
    const saveId = crypto.randomUUID();
    await api.save(localeId, 0, article({ title: 'original' }), saveId);
    const before = await snapshotContent(t.db);
    const changed = await api.save(localeId, 0, article({ title: 'different' }), saveId);
    expect(changed).toMatchObject({ status: 422, body: { error: 'idempotency_key_reused' } });
    const otherBase = await api.save(localeId, 1, article({ title: 'original' }), saveId);
    expect(otherBase.body).toEqual({ error: 'idempotency_key_reused' });
    expect(await snapshotContent(t.db)).toEqual(before);
  });

  it('treats key order as irrelevant when comparing a replay (canonical JSON)', async () => {
    const { localeId } = await api.createDocument();
    const saveId = crypto.randomUUID();
    const content = article({ title: 'order' });
    await api.save(localeId, 0, content, saveId);
    const reordered = Object.fromEntries(Object.entries(content).reverse());
    expect((await api.save(localeId, 0, reordered, saveId)).body).toMatchObject({ replayed: true });
  });
});

describe('concurrent saves', () => {
  it('lets exactly one of several concurrent saves on the same base win', async () => {
    const { localeId } = await api.createDocument();
    await api.save(localeId, 0, article({ title: 'base' }));
    const titles = ['a', 'b', 'c', 'd', 'e'];
    const results = await Promise.all(
      titles.map((title) => api.as(signedIn('editor')).save(localeId, 1, article({ title }))),
    );
    const winners = results.filter((result) => result.status === 200);
    expect(winners).toHaveLength(1);
    expect(results.filter((result) => result.status === 409)).toHaveLength(4);
    const draft = await api.draft(localeId);
    expect(draft.draftVersion).toBe(2);
    const winnerTitle = titles[results.findIndex((result) => result.status === 200)];
    expect((draft.content as { title: string }).title).toBe(winnerTitle);
  });

  it('answers both copies of a duplicated request truthfully', async () => {
    const { localeId } = await api.createDocument();
    const saveId = crypto.randomUUID();
    const content = article({ title: 'duplicate' });
    const results = await Promise.all([
      api.save(localeId, 0, content, saveId),
      api.save(localeId, 0, content, saveId),
    ]);
    expect(results.map((result) => result.status)).toEqual([200, 200]);
    expect(results.map((result) => result.body.draftVersion)).toEqual([1, 1]);
    expect(results.filter((result) => result.body.replayed === true)).toHaveLength(1);
  });
});

describe('archived documents and published revisions', () => {
  it('refuses saves on archived documents, but still recognizes a replay of an applied save', async () => {
    const { documentId, localeId } = await api.createDocument();
    const saveId = crypto.randomUUID();
    const content = article({ title: 'before archive' });
    await api.save(localeId, 0, content, saveId);
    await exec(
      t.db,
      "UPDATE documents SET archived_at = '2026-12-01T00:00:00.000Z' WHERE id = ?",
      documentId,
    );
    expect((await api.save(localeId, 1, article({ title: 'after' }))).body).toEqual({
      error: 'document_archived',
    });
    expect((await api.save(localeId, 0, content, saveId)).body).toMatchObject({ replayed: true });
  });

  it('never changes the published revision while the draft is edited', async () => {
    const { localeId } = await api.createDocument();
    await api.save(localeId, 0, article({ title: 'published text' }));
    const published = await insertRevision(t.db, {
      localeId,
      number: 1,
      type: 'published',
      snapshotJson: canonicalJson(article({ title: 'published text' })),
      draftVersion: 1,
    });
    await publish(t.db, localeId, published);
    await api.save(localeId, 1, article({ title: 'new draft' }));
    const row = await queryFirst<{ published_revision_id: string; snapshot_json: string }>(
      t.db,
      `SELECT dl.published_revision_id, r.snapshot_json FROM document_locales AS dl
         JOIN content_revisions AS r ON r.id = dl.published_revision_id WHERE dl.id = ?`,
      [localeId],
    );
    expect(row).toEqual({
      published_revision_id: published,
      snapshot_json: canonicalJson(article({ title: 'published text' })),
    });
    expect((await api.draft(localeId)).hasUnpublishedChanges).toBe(true);
  });
});

describe('automatic checkpoints', () => {
  it('captures the previous draft at most every 15 minutes of activity', async () => {
    const client = new ContentApi(t.db, signedIn());
    const { localeId } = await client.createDocument();
    const save = async (version: number, title: string) =>
      (await client.save(localeId, version, article({ title }))).body;

    expect(await save(0, 'v1')).toMatchObject({ checkpointCreated: false }); // v0 is empty
    expect(await save(1, 'v2')).toMatchObject({ checkpointCreated: true }); // captures v1
    client.clock.advance(5);
    expect(await save(2, 'v3')).toMatchObject({ checkpointCreated: false });
    client.clock.advance(14);
    expect(await save(3, 'v4')).toMatchObject({ checkpointCreated: true }); // captures v3
    const rows = await checkpoints(localeId);
    expect(rows.map((row) => [row.draft_version, row.checkpoint_reason])).toEqual([
      [1, 'auto'],
      [3, 'auto'],
    ]);
    expect(JSON.parse(rows[1]?.snapshot_json ?? '{}')).toMatchObject({ title: 'v3' });
  });

  it('preserves the end of a previous editing session after a pause', async () => {
    const client = new ContentApi(t.db, signedIn());
    const { localeId } = await client.createDocument();
    await client.save(localeId, 0, article({ title: 'v1' }));
    await client.save(localeId, 1, article({ title: 'v2' })); // checkpoint of v1
    await client.save(localeId, 2, article({ title: 'end of session' }));
    client.clock.advance(24 * 60);
    await client.save(localeId, 3, article({ title: 'next day' }));
    const titles = (await checkpoints(localeId)).map(
      (row) => (JSON.parse(row.snapshot_json) as { title: string }).title,
    );
    expect(titles).toEqual(['v1', 'end of session']);
  });
});

describe('checkpoint retention', () => {
  it('lists every column referencing content_revisions, so pruning can exclude them', async () => {
    const tables = await queryAll<{ name: string }>(
      t.db,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
    );
    const references: string[] = [];
    for (const { name } of tables) {
      const keys = await queryAll<{ table: string; from: string; to: string }>(
        t.db,
        `PRAGMA foreign_key_list(${name})`,
      );
      for (const key of keys) {
        if (key.table === 'content_revisions' && key.to === 'id')
          references.push(`${name}.${key.from}`);
      }
    }
    expect(references.sort()).toEqual(
      revisionReferences.map(({ table, column }) => `${table}.${column}`).sort(),
    );
  });

  it(`keeps the newest ${CHECKPOINT_RETENTION} checkpoints plus every referenced one`, async () => {
    const client = new ContentApi(t.db, signedIn());
    const { documentId, localeId } = await client.createDocument();
    let version = 0;
    const saveWithCheckpoint = async () => {
      client.clock.advance(16);
      await client.save(localeId, version, article({ title: `v${version + 1}` }));
      version += 1;
    };
    // The first save has nothing to capture (v0 is empty); every later one captures one version.
    for (let index = 0; index < 40; index += 1) await saveWithCheckpoint();
    const afterBulk = await checkpoints(localeId);
    expect(afterBulk).toHaveLength(CHECKPOINT_RETENTION);

    // Reference the two oldest survivors: an English translation draft linked to one, and a
    // restore marker (within the newest 30) pointing at the other.
    const idOf = async (number: number) =>
      (
        await queryFirst<{ id: string }>(
          t.db,
          'SELECT id FROM content_revisions WHERE document_locale_id = ? AND revision_number = ?',
          [localeId, number],
        )
      )?.id ?? '';
    const translationSource = afterBulk[0]?.revision_number ?? 0;
    const restoreSource = afterBulk[1]?.revision_number ?? 0;
    const unreferenced = afterBulk[2]?.revision_number ?? 0;
    await exec(
      t.db,
      `INSERT INTO document_locales (id, document_id, locale, route_path, translation_status,
         translation_source_locale_id, translation_source_revision_id)
       VALUES (?, ?, 'en', ?, 'ai_draft', ?, ?)`,
      uid('loc'),
      documentId,
      `/en/articles/${uid('t')}`,
      localeId,
      await idOf(translationSource),
    );
    await exec(
      t.db,
      `INSERT INTO content_revisions (id, document_locale_id, revision_number, revision_type,
         snapshot_json, draft_version, restored_from_revision_id, checkpoint_reason)
       SELECT ?, ?, MAX(revision_number) + 1, 'checkpoint', '{}', 0, ?, 'restore'
         FROM content_revisions WHERE document_locale_id = ?`,
      uid('rev'),
      localeId,
      await idOf(restoreSource),
      localeId,
    );
    await saveWithCheckpoint();
    await saveWithCheckpoint();

    const remaining = (await checkpoints(localeId)).map((row) => row.revision_number);
    expect(remaining).toContain(translationSource);
    expect(remaining).toContain(restoreSource);
    expect(remaining).not.toContain(unreferenced);
    expect(remaining).toHaveLength(CHECKPOINT_RETENTION + 2);

    // Every deletion is audited with its count; numbers were assigned 1..max without gaps.
    const prunes = (await auditEvents(t.db, localeId)).filter(
      (event) => event.action === 'revision.prune',
    );
    const deleted = prunes.reduce(
      (sum, event) => sum + (JSON.parse(event.metadata_json) as { deleted: number }).deleted,
      0,
    );
    expect(deleted).toBe(Math.max(...remaining) - remaining.length);
  });

  it('never fails a save when pruning fails', async () => {
    const client = new ContentApi(t.db, signedIn());
    const { localeId } = await client.createDocument();
    for (let version = 0; version < CHECKPOINT_RETENTION + 2; version += 1) {
      client.clock.advance(16);
      await client.save(localeId, version, article({ title: `v${version}` }));
    }
    await exec(
      t.db,
      `CREATE TRIGGER test_block_checkpoint_delete BEFORE DELETE ON content_revisions
       BEGIN SELECT RAISE(ABORT, 'blocked by test'); END`,
    );
    try {
      client.clock.advance(16);
      const version = (await client.draft(localeId)).draftVersion;
      const result = await client.save(
        localeId,
        version,
        article({ title: 'still saved', body: doc('x') }),
      );
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ checkpointCreated: true });
      expect(((await client.draft(localeId)).content as { title: string }).title).toBe(
        'still saved',
      );
    } finally {
      await exec(t.db, 'DROP TRIGGER test_block_checkpoint_delete');
    }
  });
});

describe('translation approval and autosave', () => {
  it('invalidates an approval as soon as the draft changes', async () => {
    const { documentId, localeId: he } = await api.createDocument();
    const h1 = await insertRevision(t.db, { localeId: he, number: 1, type: 'published' });
    await publish(t.db, he, h1);
    const en = uid('loc');
    await exec(
      t.db,
      `INSERT INTO document_locales (id, document_id, locale, route_path, draft_json,
         translation_status, translation_source_locale_id, translation_source_revision_id,
         translation_approved_draft_version, translation_approved_source_revision_id)
       VALUES (?, ?, 'en', ?, ?, 'approved', ?, ?, 0, ?)`,
      en,
      documentId,
      `/en/articles/${uid('e')}`,
      canonicalJson(article()),
      he,
      h1,
      h1,
    );
    expect((await api.draft(en)).translation?.review.state).toBe('approved');
    expect((await api.save(en, 0, article({ title: 'edited translation' }))).status).toBe(200);
    const draft = await api.draft(en);
    expect(draft.translation?.review).toMatchObject({ state: 'required', approvedDraftVersion: 0 });
    expect((await localeRow(t.db, en))?.translation_status).toBe('ai_draft');
  });
});
