import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { RevisionSummary } from '@/lib/content/api';
import { canonicalJson } from '@/lib/content/canonical-json';
import { queryAll } from '@/server/db/query';
import { replaceDraft } from '@/server/content/revisions';

import { article, auditEvents, ContentApi, signedIn, snapshotContent } from './content-helpers';
import { createTestDatabase, exec, insertRevision, publish, type TestDatabase } from './helpers';

// Revision history: manual checkpoints, listing, reading, and restoring into a new draft.

let t: TestDatabase;
let api: ContentApi;

beforeAll(async () => {
  t = await createTestDatabase();
  api = new ContentApi(t.db, signedIn());
});

afterAll(async () => {
  await t?.dispose();
});

const revisions = (localeId: string) =>
  queryAll<Record<string, unknown>>(
    t.db,
    'SELECT * FROM content_revisions WHERE document_locale_id = ? ORDER BY revision_number',
    [localeId],
  );

/** A locale with drafts v1..v3 titled "v1".."v3" (v1 and v2 captured by checkpoints). */
async function threeVersions() {
  const client = new ContentApi(t.db, signedIn());
  const { documentId, localeId } = await client.createDocument();
  for (let version = 0; version < 3; version += 1) {
    client.clock.advance(16);
    await client.save(localeId, version, article({ title: `v${version + 1}` }));
  }
  return { client, documentId, localeId };
}

describe('manual checkpoints', () => {
  it('records the current draft once, idempotently, with an audit event', async () => {
    const { localeId } = await api.createDocument();
    await api.save(localeId, 0, article({ title: 'checkpoint me' }));
    const first = await api.post(`locales/${localeId}/checkpoints`, { expectedDraftVersion: 1 });
    expect(first.status).toBe(201);
    const revision = (first.body as { revision: RevisionSummary }).revision;
    expect(revision).toMatchObject({ type: 'checkpoint', reason: 'manual', draftVersion: 1 });
    const again = await api.post(`locales/${localeId}/checkpoints`, { expectedDraftVersion: 1 });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ revision: { id: revision.id }, created: false });
    const checkpointEvents = (await auditEvents(t.db, localeId)).filter(
      (event) => event.action === 'revision.checkpoint',
    );
    expect(checkpointEvents).toHaveLength(1);
  });

  it('refuses a stale version or an archived document without writing anything', async () => {
    const { documentId, localeId } = await api.createDocument();
    await api.save(localeId, 0, article({ title: 'x' }));
    const before = await snapshotContent(t.db);
    expect(
      (await api.post(`locales/${localeId}/checkpoints`, { expectedDraftVersion: 0 })).body,
    ).toMatchObject({
      error: 'draft_conflict',
      current: { draftVersion: 1 },
    });
    expect(await snapshotContent(t.db)).toEqual(before);
    await exec(
      t.db,
      "UPDATE documents SET archived_at = '2026-12-01T00:00:00.000Z' WHERE id = ?",
      documentId,
    );
    expect(
      (await api.post(`locales/${localeId}/checkpoints`, { expectedDraftVersion: 1 })).body,
    ).toEqual({
      error: 'document_archived',
    });
  });
});

describe('listing and reading revisions', () => {
  it('lists metadata newest first with keyset pagination and a type filter', async () => {
    const { client, localeId } = await threeVersions();
    await client.post(`locales/${localeId}/checkpoints`, { expectedDraftVersion: 3 });
    const page1 = await client.get(`locales/${localeId}/revisions?limit=2`);
    expect(page1.status).toBe(200);
    const body1 = page1.body as { items: RevisionSummary[]; nextCursor: string };
    expect(body1.items.map((item) => item.draftVersion)).toEqual([3, 2]);
    expect(Object.keys(body1.items[0] ?? {})).not.toContain('content');
    expect(body1.items[0]).toMatchObject({
      reason: 'manual',
      isLive: false,
      wasLiveAtLastArchive: false,
    });
    const page2 = await client.get(
      `locales/${localeId}/revisions?limit=2&cursor=${body1.nextCursor}`,
    );
    const body2 = page2.body as { items: RevisionSummary[]; nextCursor: string | null };
    expect(body2.items.map((item) => item.draftVersion)).toEqual([1]);
    expect(body2.nextCursor).toBeNull();
    expect((await client.get(`locales/${localeId}/revisions?type=published`)).body.items).toEqual(
      [],
    );
  });

  it('returns one revision with its content, only for its own locale', async () => {
    const { client, localeId } = await threeVersions();
    const items = (await client.get(`locales/${localeId}/revisions`)).body
      .items as RevisionSummary[];
    const oldest = items[items.length - 1];
    const result = await client.get(`locales/${localeId}/revisions/${oldest?.id}`);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ revision: { id: oldest?.id }, content: { title: 'v1' } });
    const other = await client.createDocument();
    expect((await client.get(`locales/${other.localeId}/revisions/${oldest?.id}`)).status).toBe(
      404,
    );
  });

  it('rejects invalid list parameters and unknown locales', async () => {
    const { localeId } = await api.createDocument();
    for (const query of ['type=draft', 'limit=0', 'limit=51', 'cursor=0', 'cursor=x']) {
      expect((await api.get(`locales/${localeId}/revisions?${query}`)).status, query).toBe(400);
    }
    expect((await api.get('locales/nope/revisions')).status).toBe(404);
  });
});

describe('restoring a revision', () => {
  it('creates a new draft version from the revision without changing history or publication', async () => {
    const { client, localeId } = await threeVersions();
    const published = await insertRevision(t.db, {
      localeId,
      number: 100,
      type: 'published',
      // Published from v2 (a published revision captures its draft version, like a checkpoint).
      snapshotJson: canonicalJson(article({ title: 'v2' })),
      draftVersion: 2,
    });
    await publish(t.db, localeId, published);
    const history = await revisions(localeId);
    const v1 = (await client.get(`locales/${localeId}/revisions`)).body.items as RevisionSummary[];
    const source = v1.find((item) => item.draftVersion === 1);

    const result = await client.post(`locales/${localeId}/revisions/${source?.id}/restore`, {
      expectedDraftVersion: 3,
      requestId: crypto.randomUUID(),
    });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      draftVersion: 4,
      restoredFromRevisionId: source?.id,
      replayed: false,
    });
    const draft = await client.draft(localeId);
    expect(draft.content).toMatchObject({ title: 'v1' });
    expect(draft.published?.revisionId).toBe(published);

    const after = await revisions(localeId);
    expect(after.slice(0, history.length)).toEqual(history);
    const added = after.slice(history.length);
    expect(
      added.map((row) => [row.checkpoint_reason, row.draft_version, row.restored_from_revision_id]),
    ).toEqual([
      ['before_restore', 3, null],
      ['restore', 4, source?.id],
    ]);
    expect(JSON.parse(String(added[0]?.snapshot_json))).toMatchObject({ title: 'v3' });
    expect((await auditEvents(t.db, localeId)).map((event) => event.action)).toContain(
      'revision.restore',
    );
  });

  it('is idempotent by requestId and rejects reuse for another revision', async () => {
    const { client, localeId } = await threeVersions();
    const items = (await client.get(`locales/${localeId}/revisions`)).body
      .items as RevisionSummary[];
    const [newest, oldest] = [items[0], items[items.length - 1]];
    const requestId = crypto.randomUUID();
    const body = { expectedDraftVersion: 3, requestId };
    expect(
      (await client.post(`locales/${localeId}/revisions/${oldest?.id}/restore`, body)).status,
    ).toBe(200);
    const before = await snapshotContent(t.db);
    const retry = await client.post(`locales/${localeId}/revisions/${oldest?.id}/restore`, body);
    expect(retry.body).toMatchObject({ draftVersion: 4, replayed: true });
    const reuse = await client.post(`locales/${localeId}/revisions/${newest?.id}/restore`, body);
    expect(reuse.body).toEqual({ error: 'idempotency_key_reused' });
    expect(await snapshotContent(t.db)).toEqual(before);
  });

  it('refuses a stale version, an archived document, and unknown revisions', async () => {
    const { client, documentId, localeId } = await threeVersions();
    const items = (await client.get(`locales/${localeId}/revisions`)).body
      .items as RevisionSummary[];
    const source = items[0]?.id;
    const before = await snapshotContent(t.db);
    const stale = await client.post(`locales/${localeId}/revisions/${source}/restore`, {
      expectedDraftVersion: 1,
      requestId: crypto.randomUUID(),
    });
    expect(stale.body).toMatchObject({ error: 'draft_conflict', current: { draftVersion: 3 } });
    expect(await snapshotContent(t.db)).toEqual(before);
    expect(
      (
        await client.post(`locales/${localeId}/revisions/nope/restore`, {
          expectedDraftVersion: 3,
          requestId: crypto.randomUUID(),
        })
      ).status,
    ).toBe(404);
    await exec(
      t.db,
      "UPDATE documents SET archived_at = '2026-12-01T00:00:00.000Z' WHERE id = ?",
      documentId,
    );
    const archivedResult = await client.post(`locales/${localeId}/revisions/${source}/restore`, {
      expectedDraftVersion: 3,
      requestId: crypto.randomUUID(),
    });
    expect(archivedResult.body).toEqual({ error: 'document_archived' });
  });

  it('never lets a restore and an autosave both win from the same version', async () => {
    const { client, localeId } = await threeVersions();
    const items = (await client.get(`locales/${localeId}/revisions`)).body
      .items as RevisionSummary[];
    const [restore, save] = await Promise.all([
      client.post(`locales/${localeId}/revisions/${items[items.length - 1]?.id}/restore`, {
        expectedDraftVersion: 3,
        requestId: crypto.randomUUID(),
      }),
      client.as(signedIn()).save(localeId, 3, article({ title: 'typed meanwhile' })),
    ]);
    expect([restore.status, save.status].sort()).toEqual([200, 409]);
    const draft = await client.draft(localeId);
    expect(draft.draftVersion).toBe(4);
    expect((draft.content as { title: string }).title).toBe(
      restore.status === 200 ? 'v1' : 'typed meanwhile',
    );
  });

  it('applies nothing when the restore source disappears before the batch (atomic)', async () => {
    const { client, localeId } = await threeVersions();
    const before = await snapshotContent(t.db);
    await expect(
      replaceDraft(
        { db: t.db, actorId: 'test', now: client.clock.now },
        {
          localeId,
          expectedDraftVersion: 3,
          requestId: crypto.randomUUID(),
          json: canonicalJson(article({ title: 'from a pruned revision' })),
          safetyReason: 'before_restore',
          marker: { restoredFromRevisionId: 'pruned-revision' },
          status: 'keep',
          audit: { action: 'revision.restore', metadata: {} },
        },
      ),
    ).rejects.toThrow(/FOREIGN KEY/);
    expect(await snapshotContent(t.db)).toEqual(before);
  });
});
