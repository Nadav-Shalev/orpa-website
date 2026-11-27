import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getPlatformProxy } from 'wrangler';

import { run, type SqlValue } from '@/server/db/query';

const root = fileURLToPath(new URL('../..', import.meta.url));
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

export interface TestDatabase {
  db: D1Database;
  /** Runs a wrangler command against this database (`--local --persist-to <temp dir>`). */
  wrangler: (...args: string[]) => string;
  dispose: () => Promise<void>;
}

export interface TestDatabaseOptions {
  /** Also load db/seed/development.sql. */
  seed?: boolean;
  /**
   * Replaces the default "apply every migration" step (e.g. to build an older schema first). Runs
   * with the wrangler CLI before the Miniflare proxy opens.
   */
  prepare?: (wrangler: (...args: string[]) => string) => void;
}

/**
 * A fresh, disposable local D1 database with every migration applied by the real wrangler CLI.
 * `seed: true` also loads db/seed/development.sql. All CLI writes happen before the Miniflare
 * proxy opens, so two processes never write the same SQLite file at once.
 */
export async function createTestDatabase({
  seed = false,
  prepare,
}: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const persistDir = mkdtempSync(join(tmpdir(), 'orpa-d1-test-'));
  const wrangler = (...args: string[]) =>
    execFileSync(process.execPath, [wranglerBin, ...args, '--local', '--persist-to', persistDir], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
    });

  if (prepare) prepare(wrangler);
  else wrangler('d1', 'migrations', 'apply', 'DB');
  if (seed) wrangler('d1', 'execute', 'DB', '--file=db/seed/development.sql');

  // wrangler's --persist-to adds a `v3` subdirectory; getPlatformProxy's persist path does not.
  const proxy = await getPlatformProxy<Env>({
    configPath: join(root, 'wrangler.jsonc'),
    persist: { path: join(persistDir, 'v3') },
    remoteBindings: false,
  });

  return {
    db: proxy.env.DB,
    wrangler,
    dispose: async () => {
      await proxy.dispose();
      rmSync(persistDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

let sequence = 0;

/** Unique, readable identifier for test rows. */
export function uid(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}-${crypto.randomUUID().slice(0, 8)}`;
}

export function exec(db: D1Database, sql: string, ...params: SqlValue[]) {
  return run(db, sql, params);
}

export async function insertDocument(db: D1Database, type = 'page'): Promise<string> {
  const id = uid('doc');
  await exec(db, 'INSERT INTO documents (id, type) VALUES (?, ?)', id, type);
  return id;
}

export interface LocaleInput {
  documentId: string;
  locale: string;
  routePath?: string;
  draftJson?: string;
  translationStatus?: string;
  sourceLocaleId?: string | null;
  sourceRevisionId?: string | null;
}

export async function insertLocale(db: D1Database, input: LocaleInput): Promise<string> {
  const id = uid('loc');
  await exec(
    db,
    `INSERT INTO document_locales
       (id, document_id, locale, route_path, draft_json, translation_status,
        translation_source_locale_id, translation_source_revision_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.documentId,
    input.locale,
    input.routePath ?? `/${input.locale}/${uid('page')}`,
    input.draftJson ?? '{}',
    input.translationStatus ?? 'original',
    input.sourceLocaleId ?? null,
    input.sourceRevisionId ?? null,
  );
  return id;
}

export interface RevisionInput {
  localeId: string;
  number: number;
  type: 'checkpoint' | 'published';
  snapshotJson?: string;
  draftVersion?: number;
  restoredFromId?: string | null;
}

export async function insertRevision(db: D1Database, input: RevisionInput): Promise<string> {
  const id = uid('rev');
  await exec(
    db,
    `INSERT INTO content_revisions
       (id, document_locale_id, revision_number, revision_type, snapshot_json, draft_version,
        restored_from_revision_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.localeId,
    input.number,
    input.type,
    input.snapshotJson ?? '{}',
    input.draftVersion ?? 0,
    input.restoredFromId ?? null,
  );
  return id;
}

export function publish(db: D1Database, localeId: string, revisionId: string) {
  return exec(
    db,
    'UPDATE document_locales SET published_revision_id = ? WHERE id = ?',
    revisionId,
    localeId,
  );
}

export const UNIQUE = /UNIQUE constraint failed/;
export const CHECK = /CHECK constraint failed/;
export const FOREIGN_KEY = /FOREIGN KEY constraint failed/;
