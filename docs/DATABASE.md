# DATABASE.md — Cloudflare D1 Schema & Local Database

Reference for the application database introduced in ORPA-002 (extended in ORPA-003 and ORPA-004). The schema itself lives in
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
  plain nullable `TEXT` holding `users.id` (migration 0002). They deliberately have **no foreign
  key** (decided in ORPA-003): the audit trail must survive any future account change, and SQLite
  could add one only by rebuilding the tables.
- **Transactions:** D1 has no interactive transactions (BEGIN … COMMIT across calls), but
  `db.batch([...])` runs its prepared statements as **one atomic transaction** (all or nothing).
  Related writes — especially security-sensitive ones — go in one batch or one statement. Better
  Auth's own multi-step flows run without a transaction (its D1 adapter has `transaction: false`).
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

## Authentication tables (migration `0002_auth_foundation.sql`, ORPA-003)

Schema required by **Better Auth 1.7.26** (pinned exactly) with the two-factor plugin. Better
Auth's camelCase models/fields are mapped to these snake_case names in
`src/server/auth/schema.ts`; `tests/db/auth-schema.test.ts` runs Better Auth's own migration
planner (`getMigrations`) against a migrated database and fails if anything is missing (it only
notes that our timestamp columns are `TEXT` — STRICT tables cannot declare `date`; Better Auth
writes `toISOString()` values, the same format as the rest of the schema). All tables are STRICT;
foreign keys `ON DELETE RESTRICT`; booleans are 0/1 integers.

| Table                | Purpose and key rules                                                                                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`              | Admin accounts: `name`, unique lower-cased `email` (`CHECK email = lower(email)`), `email_verified`, `image`, **`role` ∈ `admin`, `editor`** (server-owned), `two_factor_enabled` (set only after a TOTP code verifies the enrollment), timestamps. Never hard-deleted. |
| `auth_sessions`      | Sessions: unique `token` (only ever in an HttpOnly cookie), `user_id`, `expires_at`, `ip_address`, `user_agent`, **`assurance` ∈ `password`, `two_factor`** (default `password`; set by a Better Auth hook — only second-factor sessions grant admin access).           |
| `auth_accounts`      | Sign-in methods: unique (`provider_id`, `account_id`). Only `credential` (email + password; `account_id` = user id; `password` = scrypt hash `salt:key`). OAuth columns exist for Better Auth's schema and stay NULL.                                                   |
| `auth_verifications` | Short-lived values: pending two-factor challenges (`2fa-…`) and their attempt counters.                                                                                                                                                                                 |
| `auth_two_factors`   | One TOTP enrollment per user: `secret` and `backup_codes` **encrypted** with `BETTER_AUTH_SECRET`; `verified` (default 0 — fail closed); `failed_verification_count`, `locked_until` (account lockout).                                                                 |
| `auth_rate_limits`   | Our fixed-window counters: `key` = HMAC-SHA-256 of `<scope>:<value>` (keyed with a secret-derived key — no email or IP stored), `window_start_ms` (epoch ms, an exception to the ISO-text rule for single-statement arithmetic), `count` ≥ 1.                           |

**Indexes:** `auth_sessions (user_id)`, `auth_accounts (user_id)`,
`auth_verifications (identifier)`, plus the automatic unique indexes (`users.email`,
`auth_sessions.token`, `auth_accounts (provider_id, account_id)`, `auth_two_factors.user_id`).

**Rules:** accounts are created only by the local CLI (`npm run auth:accounts:local`; see
`docs/HANDOFF.md` → Authentication); the development seed contains no accounts; never put
credentials, sessions, TOTP secrets, or recovery codes in the repository. Rotating
`BETTER_AUTH_SECRET` makes stored TOTP secrets and recovery codes unreadable (accounts must be
reset with `reset-two-factor` and re-enrolled). `db/queries/verify.sql` checks that every user has
a credential account, enrolled users have a verified TOTP row, and `two_factor` sessions belong to
enrolled users. `db/queries/inspect.sql` shows counts and per-user role/2FA status — never secrets,
hashes, or tokens.

## Content engine additions (migration `0003_content_engine.sql`, ORPA-004)

Additive only (new nullable columns, triggers, views, indexes); 0001 and 0002 are unchanged.
Specification: `docs/ORPA-004_PLAN.md`.

| Object                                                                                        | Purpose                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `document_locales.draft_saved_at`, `draft_saved_by`                                           | When / by whom the draft was last replaced (autosave, restore, translation). `draft_saved_by` is a soft reference to `users.id`.                                                                                                                                                                                                                            |
| `document_locales.draft_save_id`                                                              | Id of the last request that replaced the draft (autosave `saveId`, restore/translation `requestId`) — recognizes a retry of that request (see "Autosave and idempotency").                                                                                                                                                                                  |
| `document_locales.translation_approved_draft_version`, `…_source_revision_id`, `…_at`, `…_by` | **Draft-level, version-bound translation approval:** a human approved exactly this draft version against this published source revision. Any later draft change moves `draft_version`, so the approval no longer matches. Kept as a record of the last approval. `…_source_revision_id` references `content_revisions(id)`.                                 |
| `content_revisions.translation_source_revision_id`                                            | **Immutable provenance** of a published translation revision: the source's published revision it was approved against. Only on `published` revisions, only pointing at a published revision of another locale of the same document (trigger).                                                                                                               |
| `content_revisions.checkpoint_reason`                                                         | `auto`, `manual`, `before_restore`, `restore`, `before_translation`; NULL for published revisions (trigger) and for checkpoints written before 0003.                                                                                                                                                                                                        |
| Trigger `document_locales_approval_matches_draft`                                             | `translation_status = 'approved'` only while the approval tuple matches the current `draft_version` and the draft's source revision, which must be published. Fires on `UPDATE OF draft_version, translation_status, translation_approved_draft_version, translation_approved_source_revision_id` (statements that move only other columns are unaffected). |
| Trigger `content_revisions_provenance_valid` / `content_revisions_published_has_no_reason`    | Provenance and checkpoint-reason rules above.                                                                                                                                                                                                                                                                                                               |
| Trigger `documents_type_immutable`                                                            | Content validation depends on the type; it never changes.                                                                                                                                                                                                                                                                                                   |
| View `draft_translation_freshness`                                                            | Explicit name for the 0001 view `translation_freshness` (kept unchanged): is the **draft** based on the source's current published revision?                                                                                                                                                                                                                |
| View `published_translation_freshness`                                                        | Is the **live** translation outdated? Compares the provenance of the currently published translation revision with the source's current published revision. Approving or editing an unpublished draft never changes it.                                                                                                                                     |
| Indexes                                                                                       | Partial indexes on `restored_from_revision_id`, both `translation_source_revision_id` columns, and `translation_approved_source_revision_id` (retention reference checks, FK checks on delete).                                                                                                                                                             |

**`translation_status` semantics since 0003:** `original` = authored in this locale; `ai_draft` =
translation whose **review is required** (machine or human — a documented compromise to avoid a
table rebuild; the API calls it `review: 'required'` and never exposes `ai_draft`); `approved` =
the exact current draft version is approved (enforced by the trigger). Rows written before 0003
with `approved` but no approval tuple are treated as review-required (fail closed) and reported by
`db/queries/verify.sql`.

**Deprecated:** `document_categories` (document-global and unversioned). Article category
assignments now live in each locale's content (`categoryIds`) and become public only when that
locale is published. The table is no longer read or written; dropping it needs owner approval.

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

| Need                                  | How the schema supports it                                                                                                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Independent Hebrew and English drafts | Each locale row has its own `draft_json`.                                                                                                                                                                                                                                       |
| Autosave                              | Compare-and-increment: `UPDATE … SET draft_json = ?, draft_version = draft_version + 1 WHERE id = ? AND draft_version = ?` — `meta.changes = 0` means someone else saved first.                                                                                                 |
| Independent publication per language  | Each locale row has its own `published_revision_id`. A composite foreign key forces it to be a revision **of the same locale**; a trigger forces it to be a `published` revision.                                                                                               |
| Immutable published revisions         | Triggers: no `UPDATE` of any revision; no `DELETE` of a `published` revision.                                                                                                                                                                                                   |
| Periodic recovery checkpoints         | `checkpoint` revisions. Old checkpoints may be pruned later — unless a restore or a translation references them (foreign keys block it).                                                                                                                                        |
| Restore without losing history        | One batch: `before_restore` checkpoint of the current draft (unless captured), `restore` marker checkpoint with `restored_from_revision_id`, CAS draft update to the (schema-upgraded) snapshot as a **new draft version**. Nothing existing changes; publication is untouched. |
| Soft delete and restoration           | `documents.archived_at` / `archived_by`; restoring clears them. Hard deletes are blocked by foreign keys.                                                                                                                                                                       |
| AI translation with human approval    | `translation_status` ∈ `original`, `ai_draft`, `approved`; plus the source locale row and the **immutable source revision** the translation was made from (see below).                                                                                                          |

### Autosave and idempotency (ORPA-004)

`PUT /api/admin/content/locales/{id}/draft` with `{ baseVersion, saveId, content }`
(`src/server/content/drafts.ts`). Content is validated (schema v1, draft level) and stored as
canonical JSON. One `db.batch()` under one precondition (`draft_version = baseVersion`, document
not archived): automatic checkpoint of the previous draft, `documents.updated_at`, and — last —
the compare-and-set `UPDATE` (`draft_version + 1`, `draft_saved_at/by`, `draft_save_id = saveId`,
`approved` → `ai_draft`). Outcomes:

- applied → `200 { draftVersion, savedAt, replayed: false, checkpointCreated }`;
- `draft_save_id = saveId`, `draft_version = baseVersion + 1`, and stored JSON = canonical request
  → **replay** `200 { replayed: true }` (lost response; nothing written);
- `draft_save_id = saveId` otherwise → `422 idempotency_key_reused` (nothing written);
- stale base → `409 draft_conflict { current: { draftVersion, savedAt, savedBy } }` — a newer
  version is never overwritten and an older payload is never reported as current;
- archived → `409 document_archived`.

Only the **last** request id is stored: with one in-flight write per locale (client contract),
only the most recent request can need a replay; any older request is either superseded (conflict
is the truthful answer) or was never applied (its base is stale). No idempotency table is needed.

### Checkpoints and retention (ORPA-004)

- `auto`: taken inside an autosave batch, of the **previous** draft, when no revision of the
  locale was created in the last 15 minutes and that draft version is not captured yet (so a long
  session yields one every ~15 minutes and the end of a session survives a pause).
- `manual` / `before_restore` / `before_translation` / `restore`: see the content API.
- **Retention** (`src/server/content/revisions.ts`): the newest 30 checkpoints per locale are
  kept; older checkpoints are deleted only when no column references them
  (`restored_from_revision_id`, both `translation_source_revision_id` columns,
  `translation_approved_source_revision_id`, `published_revision_id` — the list is checked against
  the schema's foreign keys by `tests/db/content-drafts.test.ts`). Published revisions are never
  deleted (trigger). Pruning runs after a checkpoint insert as a separate best-effort batch (an
  audit event `revision.prune` with the count, then the delete); a failure is logged and never
  affects the save.

### Publication, archive, and routes (ORPA-004)

`src/server/content/publishing.ts` — every change to what the public site shows:

- **Publish** (`POST locales/{id}/publish { expectedDraftVersion, allowOutdatedTranslation? }`,
  `content.publish`): publish-level validation (required fields, SEO lengths, existing
  non-archived categories, existing practice-area documents, **no media reference** in
  ORPA-004), then one batch: `INSERT … SELECT` of a new `published` revision copied from the
  stored draft at the expected version (precondition: not archived; translations need an approval
  of the exact version, and an acknowledged or current source), pointer update, `updated_at`,
  audit — the last three conditioned on the new revision id. A repeat of the same version (same
  provenance) returns the existing revision (`alreadyPublished: true`).
- **Unpublish** (`{ expectedPublishedRevisionId }`): pointer → NULL only if that revision is still
  live; otherwise `409 publication_conflict` (a newer publication is never cancelled); offline →
  `{ changed: false }`.
- **Archive**: audit (with the revisions that were live), clear every locale's pointer, set
  `archived_at/by`. **Unarchive** only clears `archived_at/by` — nothing becomes public; to bring
  content back, restore the previously live revision into a new draft and publish it explicitly
  (a new revision; there is no pointer reuse).
- **Route change** (`PATCH locales/{id}/route { slug, expectedRoutePath }`): only for a locale
  with **no published revision ever** (`409 route_locked` otherwise, permanently — redirect
  support is a later milestone); `409 route_conflict` if the route changed meanwhile; repeating an
  applied change is a no-op.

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
updates, re-translates, or publishes a translation automatically.

**Since 0003 (ORPA-004)** `translation_source_revision_id` on `document_locales` is the source of
the **current draft**, so this view answers a draft question and is also available as
`draft_translation_freshness`. Freshness of the **public** translation comes from
`published_translation_freshness`, which reads the immutable provenance of the currently
published translation revision: approving a new draft against a newer source revision leaves the
live translation outdated until that draft is published (owner correction, 2026-11-27).

### Translation review in the content API (ORPA-004)

`src/server/content/translations.ts`:

- **Start:** `POST documents/{id}/locales` with `translation: { sourceLocale, mode }` — the new
  locale is "review required", linked to the source's current published revision (`copy` seeds
  the draft with the source snapshot).
- **Approve** (`translations.review`): `{ expectedDraftVersion, sourceRevisionId }`, CAS on the
  draft version and on "source's current published revision = `sourceRevisionId`"
  (`409 draft_conflict` / `source_changed`); writes the approval tuple and the draft linkage.
- **Edit:** any draft replacement (autosave, restore, translation hook) moves `draft_version` →
  the approval no longer matches → publishing returns `409 translation_review_required`; the live
  revision is untouched.
- **Publish:** records `content_revisions.translation_source_revision_id` = the approved source.
  If that source is no longer the source's published revision, publishing requires
  `allowOutdatedTranslation: true` (`409 translation_outdated` otherwise). Re-approving an
  unchanged draft against a newer source and publishing creates a new revision with the new
  provenance.
- **Detach:** back to `original` (source and approval cleared; live provenance stays until a new
  revision is published).
- **Provider hook (no endpoint, no provider):** `applyTranslationDraft` replaces the draft only on
  an explicit human action, keeps the previous draft in a `before_translation` checkpoint, and
  leaves the result "review required".

### Categories (ORPA-004)

- **Definitions** (`categories`, `src/server/content/categories.ts`, `content.publish`): create
  (client-id idempotent), update (last write wins, audited field names), archive / unarchive.
  Effective on the public site immediately (owner decision). Slugs follow the route slug rules.
- **Assignments** live in article content (`categoryIds`, ≤ 10, unique): autosaved, checkpointed,
  restorable, independent per language, and public only after that locale is published.
  Publishing validates that every assigned category exists and is not archived.
- **Public filtering** (`listPublished` in `src/server/content/public.ts`) reads the **published
  snapshot** with `json_each(snapshot_json, '$.categoryIds')` and ignores archived categories, so
  draft assignments are never visible. Expected volume makes this cheap; a projection table
  maintained in the publish/unpublish/archive batches is the documented fallback if ever needed.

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
| `npm run auth:accounts:local -- …`     | Create accounts / set a password / reset 2FA in the local database (ORPA-003)   |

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
real contact details), with schema-version-1 content in canonical JSON: an About page (Hebrew
original published; English translation approved at its current draft version and published with
provenance, so it is fresh — `/he/about` is still served by the prerendered placeholder), an
article (Hebrew published in the sample category plus a newer unpublished draft; English
translation whose review is required, unpublished), an archived practice area, one category
definition, one media record, `contact` / `social_links` settings with `example.com`
placeholders, and two audit events. It contains **no accounts** — create local accounts with
`npm run auth:accounts:local` (fake addresses). `db:reset:local` deletes local accounts; to add
a new migration to an existing local database without losing accounts, use `db:migrate:local`.
