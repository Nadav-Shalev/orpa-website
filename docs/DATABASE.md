# DATABASE.md — Cloudflare D1 Schema & Local Database

Reference for the application database introduced in ORPA-002. The schema itself lives in
`migrations/` (heavily commented SQL); this file explains the model, the conventions, and how to
work with the **local** database. Project state and decisions: `docs/HANDOFF.md`.

> **Local only.** No remote D1 database exists. Every command below uses `--local`. Creating a
> remote database, running `--remote` commands, or deploying requires explicit owner approval.

---

## Binding and configuration

| Item              | Value                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------- |
| Binding name      | `DB` (`env.DB` in Worker code, type `D1Database`)                                            |
| Database name     | `orpa-dolev` (`wrangler.jsonc`)                                                              |
| `database_id`     | **none** — not needed for local D1; added only when a remote DB is approved                  |
| Migrations folder | `migrations/` (applied in filename order, tracked in `d1_migrations`)                        |
| Local storage     | `.wrangler/state/v3/d1/` (git-ignored), shared by wrangler CLI, `astro dev`, `astro preview` |
| Types             | `worker-configuration.d.ts` (`npm run cf-typegen` after changing `wrangler.jsonc`)           |

## Conventions

- **STRICT tables** (SQLite type enforcement).
- **IDs:** `TEXT` primary keys holding application-generated UUIDs (`crypto.randomUUID()`).
  Portable across environments and imports; matches Better Auth's text IDs. The development seed
  uses readable `dev-…` IDs.
- **Timestamps:** UTC ISO-8601 strings with milliseconds, e.g. `2026-11-26T10:15:30.123Z`
  (`strftime('%Y-%m-%dT%H:%M:%fZ','now')` in SQL, `new Date().toISOString()` in TypeScript — same
  format, sorts correctly as text). Exception: wrangler's own `d1_migrations.applied_at`.
- **No cascades:** every foreign key is `ON DELETE RESTRICT`. History is never deleted implicitly.
  D1 enforces foreign keys by default.
- **JSON columns** (`*_json`) must contain a JSON **object** (`json_valid` + `json_type` checks).
  Use `toJson()` / `parseJsonObject()` from `src/server/db/json.ts`.
- **Small fixed per-locale labels** (category names, alt text) are `_he` / `_en` columns. Content
  with its own lifecycle (drafts, publication) has **one row per locale** (`document_locales`).
- **Actor columns** (`archived_by`, `created_by`, `uploaded_by`, `updated_by`, `actor_id`) are
  plain nullable `TEXT` without a foreign key until Better Auth (ORPA-003) defines users.
- **Locale values** in SQL (`'he'`, `'en'`) must match `src/i18n/config.ts`; `tests/db` checks it.
  Value lists in `src/server/db/schema.ts` mirror the SQL `CHECK`s; tests check every value.
- **Always parameterized SQL:** `queryAll` / `queryFirst` / `run` in `src/server/db/query.ts`.
- **D1 quirk:** a compound `SELECT` (`UNION ALL` …) may have only a few terms — use separate
  statements or scalar subqueries.

## Tables (migration `0001_initial_schema.sql`)

| Table                 | Purpose and key rules                                                                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `documents`           | A page, article, or practice area (`type` ∈ `page`, `article`, `practice_area`). Soft delete only: `archived_at`, `archived_by` (`archived_by` requires `archived_at`).                                                               |
| `document_locales`    | One localized version: `locale`, unique `route_path`, working `draft_json`, `draft_version` (≥ 0), `published_revision_id`, translation metadata. Unique `(document_id, locale)`.                                                     |
| `content_revisions`   | Immutable snapshots: `revision_type` ∈ `checkpoint`, `published`; `revision_number` (≥ 1, unique per locale); `snapshot_json`; `draft_version` at snapshot time; `restored_from_revision_id` (same locale); `created_by`.             |
| `media_assets`        | Metadata for future R2 objects: unique `object_key` (no leading `/`), `mime_type`, `original_filename`, `size_bytes` ≥ 0, optional `width`/`height`, `alt_text_he`/`alt_text_en`, `uploaded_at`/`uploaded_by`. No R2 integration yet. |
| `categories`          | Article categories: unique `slug_he` / `slug_en` (no `/`), `name_he` / `name_en`, `sort_order`, `archived_at`.                                                                                                                        |
| `document_categories` | Many-to-many `documents` ↔ `categories` (composite primary key). Intended for articles (checked by `db/queries/verify.sql`).                                                                                                          |
| `site_settings`       | One JSON object per `key` (`contact`, `social_links`, …). Keys are format-checked, not a fixed list, so new settings never need a table rebuild; each key's shape is validated in server code (ORPA-004).                             |
| `audit_events`        | Append-only trail: `occurred_at`, `actor_id`, `action` (e.g. `document.publish`), `entity_type`, `entity_id`, `metadata_json`. UPDATE and DELETE are blocked by triggers.                                                             |

**Indexes:** `documents (type, archived_at)`, `document_locales (locale, published_revision_id)`,
`document_locales (translation_source_locale_id)`,
`content_revisions (document_locale_id, revision_type, created_at)`, `media_assets (uploaded_at)`,
`document_categories (category_id)`, `audit_events (entity_type, entity_id, occurred_at)`,
`audit_events (occurred_at)`, plus the automatic indexes behind every `UNIQUE` constraint.

### Route paths

`route_path` is the full canonical public path, **including the locale prefix**, stored decoded
(Unicode): `/he`, `/he/about`, `/en/articles/example`, `/he/אודות`. Rules (SQL `CHECK`, exact and
case-sensitive — `LIKE '/he%'` would wrongly accept `/hello`):

- equals `/<locale>` or starts with `/<locale>/` — so `/hello` is **not** a Hebrew route and
  `/en/about` is not a Hebrew route;
- no trailing slash (`/he/about/` is rejected), no `//`, no space, `?`, or `#`.

Paths built with `localizePath()` from `src/i18n/utils.ts` always satisfy these rules (tested).
Route paths stay reserved while a document is archived, so restoring never collides.

## Content lifecycle

| Need                                  | How the schema supports it                                                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Independent Hebrew and English drafts | Each locale row has its own `draft_json`.                                                                                                                                         |
| Autosave                              | Compare-and-increment: `UPDATE … SET draft_json = ?, draft_version = draft_version + 1 WHERE id = ? AND draft_version = ?` — `meta.changes = 0` means someone else saved first.   |
| Independent publication per language  | Each locale row has its own `published_revision_id`. A composite foreign key forces it to be a revision **of the same locale**; a trigger forces it to be a `published` revision. |
| Immutable published revisions         | Triggers: no `UPDATE` of any revision; no `DELETE` of a `published` revision.                                                                                                     |
| Periodic recovery checkpoints         | `checkpoint` revisions. Old checkpoints may be pruned later — unless a restore or a translation references them (foreign keys block it).                                          |
| Restore without losing history        | Copy a snapshot into the draft and insert a new `checkpoint` with `restored_from_revision_id`. Nothing existing changes.                                                          |
| Soft delete and restoration           | `documents.archived_at` / `archived_by`; restoring clears them. Hard deletes are blocked by foreign keys.                                                                         |
| AI translation with human approval    | `translation_status` ∈ `original`, `ai_draft`, `approved`; plus the source locale row and the **immutable source revision** the translation was made from (see below).            |

### Translation freshness

A translated locale row stores `translation_source_locale_id` (the source locale row of the
**same** document — composite foreign key) and `translation_source_revision_id` (a revision **of
that source locale** — composite foreign key). Status `original` ⇔ both are `NULL`.

The read-only view **`translation_freshness`** reports one row per translation with
`is_outdated`:

- `0` when the source locale's current `published_revision_id` **is** the translation's source
  revision;
- `1` when the source has published a different revision since — or has nothing published.

Editing or autosaving the source **draft**, or recording a source checkpoint, never changes the
source's published revision, so it never makes a translation outdated. Nothing in the database
updates, re-translates, or publishes a translation automatically; re-approval (pointing
`translation_source_revision_id` at the new published revision) is an explicit action (ORPA-004).

## Commands (all local)

| Command                                | What it does                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `npm run db:reset:local`               | Delete local D1 state, apply all migrations, load the development seed          |
| `npm run db:migrate:local`             | Apply pending migrations (`wrangler d1 migrations apply DB --local`)            |
| `npm run db:migrations:list:local`     | List unapplied migrations                                                       |
| `npm run db:seed:local`                | Load `db/seed/development.sql` (fresh database only; use `db:reset:local`)      |
| `npm run db:inspect:local`             | Schema objects, applied migrations, row counts, locale/translation overview     |
| `npm run db:verify:local`              | `quick_check`, `foreign_key_check`, invariants (healthy = `ok` + no other rows) |
| `npm run db:query:local -- "SELECT …"` | Ad-hoc SQL against the local database                                           |
| `npm run test:db`                      | D1 integration tests (each file uses a fresh temporary database)                |

Stop `npm run dev` / `npm run preview` before `db:reset:local` (Windows locks open SQLite files).
Wrangler telemetry can be disabled with `WRANGLER_SEND_METRICS=false`.

## Writing a new migration

1. `npx wrangler d1 migrations create DB <short_name>` (creates `migrations/000N_<short_name>.sql`),
   or create the next numbered file by hand.
2. **Never edit a migration that has been applied anywhere** (including a teammate's local DB);
   add a new one. Prefer additive changes (`CREATE TABLE`, `ALTER TABLE … ADD COLUMN`,
   `CREATE INDEX`). No destructive changes (drops, table rebuilds that lose data) without owner
   approval. SQLite cannot alter a `CHECK` or foreign key in place — that needs a table rebuild
   (`PRAGMA defer_foreign_keys = on` inside the migration), so plan constraints carefully.
3. Update `src/server/db/schema.ts`, this file, and `db/queries/inspect.sql` if needed.
4. `npm run db:migrate:local`, then `npm run test:db` and `npm run verify`.

## Development seed

`db/seed/development.sql` is **development-only** fake data (no client data, no Wix content, no
real contact details): an About page (Hebrew original + approved English translation, both
published), an article (Hebrew draft + English AI draft, outdated because the source is
unpublished), an archived practice area, one category, one media record, `contact` /
`social_links` settings with `example.com` placeholders, and two audit events.
