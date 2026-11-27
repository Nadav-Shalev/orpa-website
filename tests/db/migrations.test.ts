import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { queryAll } from '@/server/db/query';

import { createTestDatabase, type TestDatabase } from './helpers';

// 0001 (content) + 0002 (users and authentication, ORPA-003); 0003 (ORPA-004) adds no tables.
const tables = [
  'audit_events',
  'auth_accounts',
  'auth_rate_limits',
  'auth_sessions',
  'auth_two_factors',
  'auth_verifications',
  'categories',
  'content_revisions',
  'document_categories',
  'document_locales',
  'documents',
  'media_assets',
  'site_settings',
  'users',
];

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
});

afterAll(async () => {
  await t?.dispose();
});

describe('migrations on a fresh local database', () => {
  it('records the applied migrations, in order', async () => {
    const rows = await queryAll<{ name: string }>(
      t.db,
      'SELECT name FROM d1_migrations ORDER BY id',
    );
    expect(rows.map((row) => row.name)).toEqual([
      '0001_initial_schema.sql',
      '0002_auth_foundation.sql',
      '0003_content_engine.sql',
    ]);
  });

  it('is a no-op when applied again', () => {
    expect(t.wrangler('d1', 'migrations', 'apply', 'DB')).toMatch(/No migrations to apply/);
  });

  it('creates exactly the expected tables, all STRICT', async () => {
    const rows = await queryAll<{ name: string; type: string; strict: number }>(
      t.db,
      'PRAGMA table_list',
    );
    const appTables = rows.filter(
      (row) =>
        row.type === 'table' &&
        !row.name.startsWith('sqlite_') &&
        !row.name.startsWith('_cf_') &&
        row.name !== 'd1_migrations',
    );
    expect(appTables.map((row) => row.name).sort()).toEqual(tables);
    expect(appTables.every((row) => row.strict === 1)).toBe(true);
  });

  it('creates the expected indexes, triggers, and views', async () => {
    const rows = await queryAll<{ type: string; name: string }>(
      t.db,
      `SELECT type, name FROM sqlite_master
        WHERE type IN ('index', 'trigger', 'view') AND name NOT LIKE 'sqlite_%'
        ORDER BY type, name`,
    );
    expect(rows).toEqual([
      { type: 'index', name: 'audit_events_entity_idx' },
      { type: 'index', name: 'audit_events_occurred_idx' },
      { type: 'index', name: 'auth_accounts_user_idx' },
      { type: 'index', name: 'auth_sessions_user_idx' },
      { type: 'index', name: 'auth_verifications_identifier_idx' },
      { type: 'index', name: 'content_revisions_locale_type_created_idx' },
      { type: 'index', name: 'content_revisions_provenance_idx' },
      { type: 'index', name: 'content_revisions_restored_from_idx' },
      { type: 'index', name: 'document_categories_category_idx' },
      { type: 'index', name: 'document_locales_approved_source_idx' },
      { type: 'index', name: 'document_locales_locale_published_idx' },
      { type: 'index', name: 'document_locales_translation_revision_idx' },
      { type: 'index', name: 'document_locales_translation_source_idx' },
      { type: 'index', name: 'documents_type_archived_idx' },
      { type: 'index', name: 'media_assets_uploaded_idx' },
      { type: 'trigger', name: 'audit_events_no_delete' },
      { type: 'trigger', name: 'audit_events_no_update' },
      { type: 'trigger', name: 'content_revisions_immutable' },
      { type: 'trigger', name: 'content_revisions_keep_published' },
      { type: 'trigger', name: 'content_revisions_provenance_valid' },
      { type: 'trigger', name: 'content_revisions_published_has_no_reason' },
      { type: 'trigger', name: 'document_locales_approval_matches_draft' },
      { type: 'trigger', name: 'document_locales_publish_requires_published_revision' },
      { type: 'trigger', name: 'documents_type_immutable' },
      { type: 'view', name: 'draft_translation_freshness' },
      { type: 'view', name: 'published_translation_freshness' },
      { type: 'view', name: 'translation_freshness' },
    ]);
  });

  it('never cascades deletes: every foreign key is ON DELETE RESTRICT', async () => {
    const actions: string[] = [];
    for (const table of tables) {
      const keys = await queryAll<{ on_delete: string }>(t.db, `PRAGMA foreign_key_list(${table})`);
      actions.push(...keys.map((key) => key.on_delete));
    }
    // 0001: at least 9 keys; 0002: sessions, accounts, two-factor → users.
    expect(actions.length).toBeGreaterThanOrEqual(12);
    expect(new Set(actions)).toEqual(new Set(['RESTRICT']));
  });

  it('declares the composite keys that tie revisions and translation sources to locales', async () => {
    const rows = await queryAll<{
      id: number;
      seq: number;
      table: string;
      from: string;
      to: string;
    }>(t.db, 'PRAGMA foreign_key_list(document_locales)');
    // One entry per constraint: "(child columns) -> parent(parent columns)".
    const constraints = new Map<number, typeof rows>();
    for (const row of rows) constraints.set(row.id, [...(constraints.get(row.id) ?? []), row]);
    const described = [...constraints.values()].map((columns) => {
      const sorted = columns.sort((a, b) => a.seq - b.seq);
      const from = sorted.map((column) => column.from).join(', ');
      const to = sorted.map((column) => column.to).join(', ');
      return `(${from}) -> ${sorted[0]?.table}(${to})`;
    });
    expect(described.sort()).toEqual([
      '(document_id) -> documents(id)',
      '(document_id, translation_source_locale_id) -> document_locales(document_id, id)',
      '(id, published_revision_id) -> content_revisions(document_locale_id, id)',
      '(translation_approved_source_revision_id) -> content_revisions(id)',
      '(translation_source_locale_id, translation_source_revision_id) -> content_revisions(document_locale_id, id)',
    ]);
  });

  it('loads the development seed and passes every verify.sql check', () => {
    const output = t.wrangler('d1', 'execute', 'DB', '--json', '--file=db/queries/verify.sql');
    const [quickCheck, ...checks] = JSON.parse(output) as { results: unknown[] }[];
    expect(quickCheck?.results).toEqual([{ quick_check: 'ok' }]);
    expect(checks.length).toBeGreaterThanOrEqual(6);
    for (const check of checks) expect(check.results).toEqual([]);
  });

  it('seeds only development fixtures', async () => {
    const ids = await queryAll<{ id: string }>(
      t.db,
      'SELECT id FROM documents UNION ALL SELECT id FROM document_locales',
    );
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((row) => row.id.startsWith('dev-'))).toBe(true);
  });
});
