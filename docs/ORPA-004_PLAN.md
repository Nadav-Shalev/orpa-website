# ORPA-004 — Content Management Engine: Approved Implementation Plan (Revision 2 + final clarifications)

> **Status: CLOSED (2026-11-27).** Approved by the owner with four final clarifications (§0b),
> implemented milestone by milestone (§12), and accepted by the owner after manual testing on
> 2026-11-27. The §15 criteria are ticked with their evidence. This file remains the functional
> specification; it was not rewritten after approval. No push, deploy, remote resources, DNS
> changes, or ORPA-005 work.

## 0b. Final clarifications (binding)

1. **Safe concurrent unpublish.** Contract `POST …/locales/{id}/unpublish
{ expectedPublishedRevisionId }`. Batch: audit insert, then
   `UPDATE document_locales SET published_revision_id = NULL WHERE id = ? AND
published_revision_id = :expected`, both under the same precondition. If `meta.changes = 0`:
   pointer already NULL → 200 `{ changed: false }` (idempotent; no newer publication exists to
   cancel); pointer at another revision → `409 publication_conflict { current: {
publishedRevisionId, revisionNumber, publishedAt } }`. D1 tests: concurrent publish/unpublish
   (both orders, `Promise.all`), stale unpublish after a newer publish, repeated unpublish.
2. **Safe concurrent route updates.** Contract `PATCH …/locales/{id}/route { slug,
expectedRoutePath }`; `UPDATE … SET route_path = :new WHERE id = ? AND route_path = :expected
AND <never published> AND <not archived>`. On zero rows, classify in this order: ever published
   → `409 route_locked` (permanent); archived → `409 document_archived`; current route already
   equals the requested route → 200 `{ changed: false }` (safe retry, no audit); current ≠
   expected → `409 route_conflict { current: { routePath } }`. No last-write-wins. Concurrency
   tests: two editors from the same expected route, route change vs first publish.
3. **D1 conditional writes (batch construction rule).** A statement that affects zero rows is
   not a transaction failure, so:
   - every batch shares **one precondition** (the CAS condition) across all its statements;
     statements that would invalidate that precondition (the CAS `UPDATE` itself) run **last**,
     so audit inserts, `updated_at` touches, checkpoints, and markers are evaluated against the
     unmodified state and apply only together with the CAS write;
   - statements that create rows with a fresh UUID may be referenced by later statements via
     `EXISTS (… WHERE id = :newId)`; never condition on values an earlier request could have left
     behind (e.g. a reused `saveId`);
   - after the batch, the handler checks `results[i].meta.changes` of the primary statement; zero
     → classify and return non-2xx (or a truthful idempotent no-op), never success;
   - tests assert, per operation, that a failed CAS leaves `documents`, `document_locales`,
     `content_revisions`, `categories`, and `audit_events` unchanged (before/after snapshots);
   - the Step 1 spike verifies on Miniflare D1 that per-statement `meta.changes` is reported in
     batch results and that an error in any statement rolls back the whole batch.
4. **Media milestone dependency.** The ORPA-004 media publication gate is a temporary limitation.
   Record in HANDOFF (Open Issues) and TASKS (ORPA-005) that production-quality public pages with
   images require an operational media delivery solution before ORPA-005 is completed, and that
   whether R2 uploads + media delivery must move earlier is to be **reassessed before ORPA-005
   implementation starts**. No media library in ORPA-004.

## Context

ORPA-001…003 delivered Astro 7 + Cloudflare Workers + local D1, the 8-table content schema
(0001), and Better Auth with mandatory TOTP, roles, and a deny-by-default guard (0002). ORPA-004
turns that schema into a secure bilingual content engine (pages, articles, practice areas;
independent he/en drafts with autosave; explicit publishing; immutable revisions; checkpoints;
restore; archive; categories; translation review and freshness) and makes published content
visible on the public site without a rebuild or deployment. The editor UI, media library, AI
translation, and inline editing remain later milestones.

---

## 0. What changed in Revision 2 (owner corrections → plan changes)

| #   | Correction                                       | Change in this plan                                                                                                                                                                                                                                                                                                                 |
| --- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Translation approval must be version-specific    | New draft-level approval tuple on `document_locales` (`translation_approved_draft_version`, `…_source_revision_id`, `…_at`, `…_by`). Publishing a translation requires approval of the **exact current** `draft_version`; any draft change invalidates it by construction (§4, §8)                                                  |
| 2   | Separate draft approval from published freshness | Immutable provenance column `content_revisions.translation_source_revision_id` captured at publish; new view `published_translation_freshness` computed from the **currently published** revision's provenance. Legacy `translation_freshness` kept untouched (draft-level) + explicit alias `draft_translation_freshness` (§4, §8) |
| 3   | No published URL changes                         | Route changes only for locales that have **never** been published; otherwise `409 route_locked`. Renames + atomic 301s deferred (§5, §10)                                                                                                                                                                                           |
| 4   | Category assignment must respect publishing      | Assignments move into each locale's **versioned content** (`categoryIds` in article content) → published only by an explicit publish, independently per language. Public filtering reads published snapshots. `document_categories` deprecated (not dropped) (§4, §7)                                                               |
| 5   | `Cache-Control: no-store` for public HTML        | Applied to CMS pages and catch-all 404s; no edge cache, no purge (§3)                                                                                                                                                                                                                                                               |
| 6   | Autosave idempotency review                      | Single last-request id + **canonical-content comparison**; formal guarantees and per-case handling; bounded idempotency records judged unnecessary (§6)                                                                                                                                                                             |
| 7   | Archive/restoration clarification                | Deliberate "restore a previously published revision → review → publish" flow, never implicit (§5)                                                                                                                                                                                                                                   |
| 8   | Static pages cutover                             | Reserved in ORPA-004; two-phase ORPA-005 cutover plan documented (§3)                                                                                                                                                                                                                                                               |
| 9   | Media references                                 | Global publish gate in ORPA-004: any media reference → `422 media_unavailable`; renderer never emits unresolved media (§4, §9)                                                                                                                                                                                                      |
| 10  | Approved decisions                               | Recorded in §14; remaining open points listed separately                                                                                                                                                                                                                                                                            |

---

## 1. Current repository findings (verified in code)

**Reusable:** schema 0001 (composite FKs force same-locale publish pointers, same-locale restore
sources, same-document translation sources; revision immutability and published-revision
retention triggers; append-only audit), `getDatabase`/`queryAll`/`queryFirst`/`run`/`toJson`/
`parseJsonObject`/`schema.ts`, `authorize()`/`can()` with all content permissions for both roles,
`guardRequest` (2FA session, role from D1, same-origin for non-GET `/api/*`, no-store/noindex
headers), the `handleAuthRequest` allowlist + exact-key body pattern, `src/lib/admin-auth.ts`
contract pattern, `hitAll()` limiter, test harnesses (`tests/db/helpers.ts`, `auth-helpers.ts`,
runtime global setup with CLI accounts). `astro/zod` is a public export of the installed
`astro@7.4.13` (verified in `node_modules/astro/package.json` exports).

**Missing:** all content write/publish/archive/restore code; content JSON schema; autosave
idempotency and "saved by"; checkpoint provenance and retention; version-bound translation
approval; published-translation provenance; per-locale versioned category assignments; an
on-demand public route; locale-specific canonical/hreflang in `BaseLayout`.
`src/server/db/documents.ts#findDocumentLocaleByRoute` returns the **draft** — never used for
public rendering.

**Conflicts (resolved by owner decisions, §14):** TASKS.md ORPA-004 lists R2 uploads and AI
translation (deferred); `translation_status` has no neutral "review required" value (reuse
`ai_draft`); AGENTS/HANDOFF "every public page prerendered" (changes to C1);
FRONTEND_GUIDELINES "same-origin POSTs" (wording → any non-GET); `document_categories` is
document-global and immediate (superseded by versioned assignments).

---

## 2. Proposed architecture

```
Admin browser (ORPA-006) ── JSON, same-origin, 2FA cookie ─┐      Visitor GET /he/… /en/…
                                                           ▼             ▼
Cloudflare asset layer: _astro/*, prerendered pages, _redirects (static wins first)
                                                           │ (no asset)
Worker (Astro) → src/middleware.ts → guardRequest (deny by default)
  ├─ /api/admin/content/[...path].ts → handleContentRequest(request, locals.auth, env)
  │     route table {method, pattern, permission, handler} → authorize() → validation
  │     (src/lib/content) → src/server/content/* → one CAS-guarded db.batch() → audit_events
  └─ /[locale]/[...slug].astro (public, prerender=false) → getPublishedByRoute()
        → published snapshot only → src/components/content/* → Cache-Control: no-store
```

- `src/lib/content/` (shared, no server imports): `schema.ts`, `rich-text.ts`, `routes.ts`,
  `upgrade.ts`, `canonical-json.ts`, `api.ts` (paths, request/response types, error codes, guards).
- `src/server/content/`: `documents.ts`, `drafts.ts`, `revisions.ts`, `publishing.ts` (publish,
  unpublish, archive, unarchive, route change — the single home for future cache purges),
  `translations.ts`, `categories.ts`, `media.ts` (deliverability gate), `public.ts`, `audit.ts`,
  `http.ts`, `handler.ts`.
- One thin route `src/pages/api/admin/content/[...path].ts`; public route
  `src/pages/[locale]/[...slug].astro`; renderers in `src/components/content/`.
- Server functions take `D1Database` + injected `now: Date`; every multi-row write is one
  `db.batch()` guarded by in-statement compare-and-set conditions; no ORM; no new npm package.

---

## 3. Public content delivery (approved: C1)

**Model:** static assets and prerendered code-owned pages stay static; CMS routes render **on
demand** from the published revision in D1. No edge HTML cache, no purge.

- Route `src/pages/[locale]/[...slug].astro` (`prerender = false`); `'/[locale]/[...slug]'` added
  to `publicRoutes` in `src/server/auth/access.ts` (otherwise the guard would redirect visitors).
- Non-locale first segments (`/api/x`, `/admin/x`, `/fr/x`) → 404 before any DB access; the path
  is validated with the stored-route rules (NFC, no trailing slash, depth ≤ 3) before querying.
- Unknown, unpublished, and archived content → identical 404 (no existence leak).
- `getPublishedByRoute` selects only `snapshot_json` of the published pointer of a non-archived
  document, plus the published routes of sibling locales (hreflang). No public function reads
  `draft_json`, checkpoints, approval data, or revision lists.
- **Headers:** `Cache-Control: no-store` on CMS pages **and** on the catch-all's 404/503
  responses; static assets keep the existing asset strategy (hashed `_astro/*`). Committed
  changes appear on the next request without rebuild/redeploy.
- `<meta name="robots" content="noindex">` when `seo.noindex`. D1 failure → generic 503 with
  `Retry-After`, error name logged only.
- `BaseLayout` optional `routes` prop (published localized paths): canonical = own route;
  hreflang only for published locales; `x-default` → Hebrew when published; switcher → translated
  page or the other locale's home. Placeholders keep current behaviour (prop omitted).
- Existing locale-scoped `_redirects` 301s (depth ≤ 3) and the root 302 are unchanged.

**Reserved routes (ORPA-004):** `/he`, `/en`, `/he/about`, `/en/about` belong to prerendered
pages. `routes.ts` lists them; creating or moving a CMS route there → `409 route_reserved`. A
build-output test asserts the list equals the set of prerendered HTML pages in `dist/client`.

**ORPA-005 cutover plan (documented now, not performed):**

1. **Deploy A — claimable reserved routes.** The reserved list gains a `claimable` flag for the
   pages being migrated. CMS documents may then be created, edited, reviewed, and published at
   those routes while the prerendered page keeps serving the URL (Cloudflare's asset layer answers
   before the Worker; in dev, Astro's static route outranks the catch-all), so nothing CMS-managed
   is exposed early. Admin shows "shadowed by static page".
2. **Readiness check.** A read-only query (script + test) confirms, in the target database, that
   every route being released has a **published, non-archived** locale for each language that
   currently has a static page; deploy B is blocked otherwise.
3. **Deploy B — release.** Remove `[locale]/about.astro` (and later `index.astro`) and their
   reserved entries in one commit; the catch-all now serves the same canonical URLs (`/he`,
   `/he/about`, …) with no URL change; hreflang now comes from published CMS locales; the build
   test confirms the reserved list shrank accordingly.
4. **Rollback:** redeploy A — the static page returns; CMS content is untouched. Root 302,
   trailing-slash 301s, and canonical policy unchanged throughout.

**Production notes (ORPA-008):** D1 location hint near Israel; measure render CPU with the
pending sign-in benchmark; primary-first sessions for admin reads if read replication is ever
enabled; edge caching (Astro route caching + Workers Cache + purge) is a separate future decision.

---

## 4. Data model and migration `0003_content_engine.sql` (additive only)

0001/0002 untouched. No table rebuilds, no drops (views included).

```sql
-- (a) Autosave metadata + idempotency (legacy rows NULL).
ALTER TABLE document_locales ADD COLUMN draft_saved_at TEXT;
ALTER TABLE document_locales ADD COLUMN draft_saved_by TEXT;     -- soft ref users.id
ALTER TABLE document_locales ADD COLUMN draft_save_id TEXT;      -- last applied save/restore/translation request

-- (b) Draft-level, version-bound translation approval.
ALTER TABLE document_locales ADD COLUMN translation_approved_draft_version INTEGER
  CHECK (translation_approved_draft_version IS NULL OR translation_approved_draft_version >= 0);
ALTER TABLE document_locales ADD COLUMN translation_approved_source_revision_id TEXT
  REFERENCES content_revisions (id) ON DELETE RESTRICT;
ALTER TABLE document_locales ADD COLUMN translation_approved_at TEXT;
ALTER TABLE document_locales ADD COLUMN translation_approved_by TEXT;  -- soft ref users.id

-- 'approved' may only describe the exact current draft version, approved against the draft's
-- source revision, which must be a published revision. Fires on the columns that change approval
-- relevance (scoped so ORPA-002 schema tests that touch other columns keep passing).
CREATE TRIGGER document_locales_approval_matches_draft
BEFORE UPDATE OF draft_version, translation_status, translation_approved_draft_version,
                 translation_approved_source_revision_id ON document_locales
WHEN NEW.translation_status = 'approved' AND (
     NEW.translation_approved_draft_version IS NOT NEW.draft_version
  OR NEW.translation_approved_source_revision_id IS NOT NEW.translation_source_revision_id
  OR (SELECT revision_type FROM content_revisions
       WHERE id = NEW.translation_approved_source_revision_id) IS NOT 'published')
BEGIN SELECT RAISE(ABORT, 'translation approval must match the current draft'); END;

-- (c) Immutable provenance of published translation revisions + checkpoint provenance reason.
ALTER TABLE content_revisions ADD COLUMN translation_source_revision_id TEXT
  REFERENCES content_revisions (id) ON DELETE RESTRICT;
ALTER TABLE content_revisions ADD COLUMN checkpoint_reason TEXT
  CHECK (checkpoint_reason IS NULL OR checkpoint_reason IN
         ('auto', 'manual', 'before_restore', 'restore', 'before_translation'));

CREATE TRIGGER content_revisions_provenance_valid
BEFORE INSERT ON content_revisions
WHEN NEW.translation_source_revision_id IS NOT NULL AND (
     NEW.revision_type <> 'published'
  OR NOT EXISTS (SELECT 1 FROM content_revisions AS s
                   JOIN document_locales AS sl ON sl.id = s.document_locale_id
                   JOIN document_locales AS tl ON tl.id = NEW.document_locale_id
                  WHERE s.id = NEW.translation_source_revision_id
                    AND s.revision_type = 'published'
                    AND sl.document_id = tl.document_id AND sl.id <> tl.id))
BEGIN SELECT RAISE(ABORT, 'invalid translation provenance'); END;

CREATE TRIGGER content_revisions_published_has_no_reason
BEFORE INSERT ON content_revisions
WHEN NEW.revision_type = 'published' AND NEW.checkpoint_reason IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'published revisions have no checkpoint_reason'); END;

CREATE TRIGGER documents_type_immutable BEFORE UPDATE OF type ON documents
WHEN NEW.type <> OLD.type BEGIN SELECT RAISE(ABORT, 'document type is immutable'); END;

-- (d) Freshness views. The 0001 view stays unchanged (draft-level linkage); explicit names:
CREATE VIEW draft_translation_freshness AS SELECT * FROM translation_freshness;
CREATE VIEW published_translation_freshness AS
SELECT t.id AS document_locale_id, t.document_id, t.locale,
       t.published_revision_id,
       pr.translation_source_revision_id AS published_source_revision_id,
       s.id AS source_locale_id,
       s.published_revision_id AS source_current_published_revision_id,
       CASE WHEN s.published_revision_id IS pr.translation_source_revision_id THEN 0 ELSE 1 END
         AS is_outdated
  FROM document_locales AS t
  JOIN content_revisions AS pr ON pr.id = t.published_revision_id
  JOIN content_revisions AS sr ON sr.id = pr.translation_source_revision_id
  JOIN document_locales AS s ON s.id = sr.document_locale_id;

-- (e) Indexes for retention reference checks and FK enforcement on delete.
CREATE INDEX content_revisions_restored_from_idx ON content_revisions (restored_from_revision_id)
  WHERE restored_from_revision_id IS NOT NULL;
CREATE INDEX content_revisions_provenance_idx ON content_revisions (translation_source_revision_id)
  WHERE translation_source_revision_id IS NOT NULL;
CREATE INDEX document_locales_translation_revision_idx
  ON document_locales (translation_source_revision_id) WHERE translation_source_revision_id IS NOT NULL;
CREATE INDEX document_locales_approved_source_idx
  ON document_locales (translation_approved_source_revision_id)
  WHERE translation_approved_source_revision_id IS NOT NULL;
```

Notes: SQLite allows `ADD COLUMN` with `CHECK` and with `REFERENCES` (default NULL) on STRICT
tables — verified on Miniflare D1 at the start of Step 3 before anything else is written.
`document_categories` is **deprecated**: ORPA-004 code never reads or writes it; seed rows removed;
dropping it later needs owner approval. Kept in sync: `schema.ts`, `DATABASE.md`,
`inspect.sql`/`verify.sql` (new invariants: archived document with a published pointer; translated
published revision without provenance; approval tuple inconsistent; legacy `approved` rows without
an approval version), `migrations.test.ts` exact lists. Dev seed updated to schema-v1 content,
approval tuples, and provenance (dev-only; `data-access.test.ts` expectations updated, documented).

**Metadata separation (correction 2):**

| Question                                                                          | Stored in                                                                              | Mutable?                                                          |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Which source revision is the **current translation draft** based on?              | `document_locales.translation_source_revision_id` (0001, reinterpreted as draft-level) | yes                                                               |
| Which **draft version** did a human approve, against which source, when, by whom? | `document_locales.translation_approved_*`                                              | yes (replaced on re-approval; invalid once `draft_version` moves) |
| Which source revision does each **published translation revision** derive from?   | `content_revisions.translation_source_revision_id`                                     | **no** (immutable row)                                            |
| Is the **public** translation outdated?                                           | `published_translation_freshness` (provenance of the current published revision)       | derived                                                           |
| Is the **draft** based on the current published source?                           | `draft_translation_freshness`                                                          | derived                                                           |

**Content JSON v1** (per `documents.type`; strict objects; `schemaVersion: 1`; stored in
**canonical form** — recursively sorted object keys — so equality checks are exact):

```ts
type MediaRef = { mediaId: string; alt?: string };
type Href = string; // https:, http:, mailto:, tel:, or '/he/…' | '/en/…' (validated)
type Action = { label: string; href: Href };
type Seo = {
  title?: string /*≤70*/;
  description?: string /*≤160*/;
  noindex?: boolean;
  image?: MediaRef;
};
type RichText = { type: 'doc'; content: Block[] }; // Tiptap/ProseMirror JSON, allowlisted:
// paragraph, heading(2|3|4), bulletList, orderedList, listItem, blockquote, horizontalRule,
// image{mediaRef, caption?}; attrs dir: rtl|ltr|auto, textAlign: start|center|end;
// inline text{marks bold|italic|underline|link{href}}, hardBreak. No raw HTML, no style.
type Section = { id: string } & (
  | { type: 'hero'; heading: string; subheading?: string; image?: MediaRef; action?: Action }
  | { type: 'richText'; heading?: string; body: RichText }
  | {
      type: 'imageText';
      heading?: string;
      body: RichText;
      image: MediaRef;
      imagePosition: 'start' | 'end';
    }
  | { type: 'practiceAreas'; heading?: string; intro?: string; documentIds: string[] | 'all' }
  | { type: 'latestArticles'; heading?: string; limit: number /*1–12*/; categoryId?: string }
  | { type: 'faq'; heading?: string; items: { id: string; question: string; answer: RichText }[] }
  | { type: 'callToAction'; heading: string; body?: string; action: Action }
  | { type: 'contact'; heading?: string; intro?: string }
);
type PageContent = { schemaVersion: 1; title: string; seo: Seo; sections: Section[] };
type ArticleContent = {
  schemaVersion: 1;
  title: string;
  summary: string;
  coverImage?: MediaRef;
  body: RichText;
  categoryIds: string[] /*≤10, unique*/;
  seo: Seo;
};
type PracticeAreaContent = {
  schemaVersion: 1;
  title: string;
  summary: string;
  icon?: MediaRef;
  body: RichText;
  sections?: Section[];
  seo: Seo;
};
```

- **Validation levels:** `draft` = structure only (empty strings allowed); `publish` = required
  fields, SEO lengths, referenced categories exist and are not archived, referenced
  `documentIds` exist with the right type, **and no media reference at all in ORPA-004** (§9).
  Reference checks use one `json_each(?)` query each (D1: 100 bound parameters max).
- **Limits:** canonical content ≤ 256 KiB; body ≤ 300 KiB; rich-text depth ≤ 12; ≤ 10 000 nodes;
  per-field caps. (D1 row limit 2 MB; limits re-checked in Step 0.)
- **Links:** scheme allowlist (no `javascript:`/`data:`/protocol-relative); internal links must be
  valid locale paths; renderer adds `rel="noopener noreferrer"` to external links and re-checks.
- **Rendering:** recursive Astro components (auto-escaped); never `set:html`.
- **Versioning:** additive changes keep `schemaVersion`; breaking changes add a pure upgrade
  function; immutable revisions are upgraded on read forever; restore writes upgraded content.
- **Validation library:** `astro/zod` (approved; export verified).

---

## 5. Content lifecycle and state transitions

**Locale (independent per language):**

```
create (draft v0) ─► DRAFT v0,v1,… ─ save/restore/checkpoint (CAS) ─┐
        ▲                │ publish(expectedDraftVersion) — CAS; translation: approval of this exact
        │                │ version required; not archived                                       │
        └ unpublish ◄────▼                                                                      │
              PUBLISHED pointer → immutable revision Pn (draft continues independently) ◄──────┘
```

`hasUnpublishedChanges` = published revision's `draft_version` ≠ current `draft_version`.
`routeLocked` = the locale has **any** `published` revision in its history.

**Route changes:** allowed (`content.edit`) only while `routeLocked` is false and the document is
not archived; otherwise `409 route_locked`. Conservative interpretation: a URL that was ever
public (even if since unpublished or archived) stays fixed until redirect support exists, because
it may be indexed or shared. Published renaming + atomic old→new 301s → ORPA-007 redirect map.

**Document:** `active ⇄ archived`. Archive (one batch): audit (metadata = revisions live at that
moment) → set `archived_at/by` → clear every locale's `published_revision_id`. While archived:
reads allowed; save/publish/checkpoint/restore/route/approve refused (`409 document_archived`).
Unarchive clears `archived_at/by` only — every locale returns **unpublished**.

**Deliberately bringing back previously published content (correction 7):**

1. Unarchive (`content.archive`) — nothing becomes public.
2. Editor opens history: `GET /documents/{id}` includes `lastArchive { archivedAt, archivedBy,
liveRevisions: { he?, en? } }` (from the archive audit event); the revision list marks those
   revisions.
3. If the current draft differs from that revision: `POST …/revisions/{revisionId}/restore` —
   the current draft is preserved in a `before_restore` checkpoint, the draft becomes the
   (schema-upgraded) revision content as a **new draft version**.
4. Translations: the restore invalidates any approval (new draft version); the reviewer
   re-approves.
5. Explicit `publish` creates a **new** published revision (identical content, new id). There is
   no "restore and publish" shortcut and no pointer re-use; nothing publishes implicitly.

**Translated locale:** `original` | review required (stored `ai_draft`) | approved (stored
`approved`, valid only while `translation_approved_draft_version = draft_version`). API/UI use
neutral names: `review: 'required' | 'approved'`; `ai_draft` never appears in contracts.

---

## 6. Concurrency and autosave

**Contract — `PUT /api/admin/content/locales/{localeId}/draft`**
Request `{ baseVersion: int ≥ 0, saveId: uuid, content }`.
200 `{ draftVersion, savedAt, replayed, checkpointCreated }` ·
409 `draft_conflict { current: { draftVersion, savedAt, savedBy } }` · 409 `document_archived` ·
422 `invalid_content { issues: [{ path, code }] }` (content never echoed) ·
422 `idempotency_key_reused` · 400/413/401/403/404/429/500/503.

**Batch (`now` injected):**

1. Auto checkpoint of the **previous** draft (`reason 'auto'`) iff `draft_version = baseVersion`,
   not archived, `draft_version > 0`, no revision already captures this `draft_version`, and no
   revision of this locale was created in the last 15 minutes.
2. `UPDATE document_locales SET draft_json = :canonical, draft_version = draft_version + 1,
draft_saved_at, draft_saved_by, draft_save_id = :saveId,
translation_status = CASE WHEN translation_status = 'approved' THEN 'ai_draft' ELSE translation_status END
WHERE id = ? AND draft_version = :baseVersion AND <not archived>` — the approval tuple is
   kept as history but no longer matches, so it is invalid by construction.
3. `documents.updated_at` conditioned on step 2 (`… AND draft_save_id = :saveId`).

**Classification when step 2 changed 0 rows** (follow-up read; affects only the response):

1. `draft_save_id = saveId` **and** `draft_version = baseVersion + 1` **and** stored
   `draft_json` = canonical request content → **replay**, 200 `replayed: true` (this payload _is_
   the current saved version; nothing newer exists, otherwise version/id would differ).
2. `draft_save_id = saveId` but content or version differs → `422 idempotency_key_reused`
   (nothing written).
3. Not found → 404; archived → 409 `document_archived`; otherwise → 409 `draft_conflict`.
   Pruning runs afterwards as a separate best-effort statement and never affects the response.

**Guarantee:** a 200 is returned only when the request's exact payload is the current draft at
the returned `draftVersion`. No request ever overwrites a newer version (CAS), and no response
ever claims an older payload is current.

| Case                                                            | Behaviour                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Save succeeded, response lost; client retries identical request | Replay 200                                                                                                                                                                                                                         |
| Retry after a newer save already succeeded (other tab/device)   | 409 `draft_conflict` with the newer version; the retry writes nothing and claims nothing (the earlier save was applied, then superseded — correct to report as conflict)                                                           |
| Same `saveId`, different content (client bug)                   | 422 `idempotency_key_reused`, nothing written                                                                                                                                                                                      |
| Two different saves on the same base                            | Exactly one 200; the other 409                                                                                                                                                                                                     |
| The same request sent twice concurrently                        | First applies; second classifies as replay → both 200 for the same version (truthful)                                                                                                                                              |
| Publish racing autosave                                         | Publish is CAS on `expectedDraftVersion` inside its INSERT…SELECT; save first → publish 409; publish first → snapshot of the seen version, later save cannot alter it                                                              |
| Restore racing autosave                                         | Restore is CAS on `expectedDraftVersion`; its `requestId` is stored in `draft_save_id`; replay iff id matches, version = expected + 1, and the latest `restore` marker points at the same revision; same id + other revision → 422 |
| Approve racing autosave                                         | Approve is CAS on `expectedDraftVersion`; save first → 409; approve first → the save resets status, approval no longer matches → publish blocked                                                                                   |
| Publish vs publish                                              | Second is a no-op returning the existing revision (pointer already at this `draft_version` with the same provenance)                                                                                                               |
| Any write vs archive                                            | `archived_at IS NULL` checked inside every write statement                                                                                                                                                                         |
| Restore vs prune of its source                                  | FK aborts the whole restore batch → 404; nothing half-applied                                                                                                                                                                      |
| Revision-number collision                                       | `MAX+1` inside the INSERT (D1 serializes writes) + UNIQUE backstop → 409 retryable                                                                                                                                                 |

**Is the single-id approach sufficient?** Yes for this CMS: the client contract allows **one
in-flight write per locale**, so only the most recent request of a client can need replay; any
older request is either already reflected (and then superseded → conflict is the true answer) or
never applied (its stale base fails CAS). Bounded idempotency records would only let the server
say "your older save was applied as vN before being superseded" — not needed for correctness.
Not adopted; revisit only if the editor ever allows parallel writes.

**Client rules (contract, for ORPA-006):** debounce 1–2 s; one write in flight per locale; after
an unknown outcome, **retry the identical request (same `saveId`, base, content) before sending
anything newer**; retry only network errors/5xx/429 (honour `Retry-After`); never auto-retry
409/422; show "saved" only for a 200 with a matching `draftVersion`; keep local edits on failure.

**Write rate limit (approved):** `hitAll` per user on state-changing content requests, 1200 per
15 minutes (continuous autosave every ~2 s ≈ 450, leaving room for several tabs); 429 +
`Retry-After`; content is never lost client-side.

---

## 7. Publishing, revisions, retention, categories

**Publish** `POST …/locales/{id}/publish { expectedDraftVersion, allowOutdatedTranslation? }`
(`content.publish`): read draft → `publish` validation → one batch:

```sql
INSERT INTO content_revisions (id, document_locale_id, revision_number, revision_type,
       snapshot_json, draft_version, translation_source_revision_id, created_by, created_at)
SELECT :id, dl.id, (SELECT COALESCE(MAX(revision_number), 0) + 1 FROM content_revisions
                     WHERE document_locale_id = dl.id),
       'published', dl.draft_json, dl.draft_version,
       CASE WHEN dl.translation_status = 'original' THEN NULL
            ELSE dl.translation_approved_source_revision_id END, :actor, :now
  FROM document_locales AS dl JOIN documents AS d ON d.id = dl.document_id
 WHERE dl.id = :locale AND dl.draft_version = :expected AND d.archived_at IS NULL
   AND (dl.translation_status = 'original'
        OR (dl.translation_status = 'approved'
            AND dl.translation_approved_draft_version = dl.draft_version
            AND dl.translation_approved_source_revision_id IS dl.translation_source_revision_id
            AND (:allowOutdated = 1 OR dl.translation_approved_source_revision_id IS
                 (SELECT s.published_revision_id FROM document_locales AS s
                   WHERE s.id = dl.translation_source_locale_id))))
   AND NOT EXISTS (SELECT 1 FROM content_revisions AS p
                    WHERE p.id = dl.published_revision_id AND p.draft_version = dl.draft_version
                      AND p.translation_source_revision_id IS <same provenance expression>);
-- then: UPDATE pointer WHERE EXISTS (new revision); documents.updated_at; audit — all conditioned
```

- Snapshot copied **server-side** from the stored draft; the other locale is never touched.
- Errors: `draft_conflict`, `document_archived`, `translation_review_required` (no valid approval
  for the current version), `translation_outdated` (approved against a source revision that is no
  longer the source's published one and not acknowledged), 422 `invalid_content` (incl.
  `media_unavailable`, unknown/archived category).
- Re-approval without a content change (same `draft_version`, new source) followed by publish
  creates a new revision with the new provenance → the public translation becomes fresh.
- **Unpublish** (approved): one locale's pointer → NULL, audited, idempotent.

**Checkpoints:** `auto` (≤ 1 per 15 min of activity, previous state), `manual`
(`POST …/checkpoints {expectedDraftVersion}`, idempotent when the version is already captured),
`before_restore` / `before_translation` (automatic before a draft replacement, skipped if
captured), `restore` (marker with `restored_from_revision_id`).

**Restore** `POST …/revisions/{revisionId}/restore { expectedDraftVersion, requestId }`
(`content.edit`): upgrade source → batch: `before_restore` checkpoint → CAS draft update
(`draft_save_id = requestId`; status `approved` → `ai_draft`; for a translated locale whose
restored revision has provenance from the same source locale, the draft linkage becomes that
provenance) → `restore` marker → audit. Publication unchanged.

**Retention:** published revisions never deleted (trigger); keep the 30 newest checkpoints per
locale; older checkpoints deleted only if unreferenced by `restored_from_revision_id`,
`document_locales.translation_source_revision_id`, `translation_approved_source_revision_id`, or
`content_revisions.translation_source_revision_id`; separate best-effort statement after a
checkpoint insert; one `revision.prune` audit event with the count. An introspection test lists
every FK referencing `content_revisions` (`pragma_foreign_key_list`) and fails if the prune query
does not exclude it.

**Categories (correction 4):**

- **Definitions** (`categories` table) are global metadata managed with `content.publish`;
  name/slug/sort/archive changes are immediately public by design (approved).
- **Assignments** are part of each article locale's content (`categoryIds`), so they are
  autosaved, checkpointed, restorable, and become public **only when that locale is published**;
  Hebrew and English are independent.
- **Public filtering against published snapshots:**
  `listPublished(db, { type: 'article', locale, categoryId?, cursor, limit })` joins the published
  pointer's revision and filters with
  `EXISTS (SELECT 1 FROM json_each(r.snapshot_json, '$.categoryIds') WHERE value = :categoryId)`
  plus `categories.archived_at IS NULL`; draft assignments are invisible by construction. Archived
  categories are hidden from listings and article pages.
- Expected volume (tens to low hundreds of articles) makes `json_each` acceptable. If
  measurements later require it, a projection table maintained inside the publish/unpublish/
  archive batches is the fallback (not built now).
- Why not extend `document_categories`: it is document-global (cannot express independent
  he/en publication) and unversioned; versioned per-locale content needs no new table.

---

## 8. Translation lifecycle

| Step    | Operation                                                                                                   | Effect                                                                                                                                                                                                                                                                                                            |
| ------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start   | `POST /documents/{id}/locales` with `translation: { sourceLocale, mode: 'copy' \| 'blank' }`                | New locale, review required; draft linkage = source's **current published** revision (`409 source_not_published` otherwise); `copy` seeds the draft with the source snapshot                                                                                                                                      |
| Edit    | autosave                                                                                                    | Never overwritten automatically; any change invalidates approval                                                                                                                                                                                                                                                  |
| Approve | `POST /locales/{id}/translation/approve { expectedDraftVersion, sourceRevisionId }` (`translations.review`) | CAS: draft at `expectedDraftVersion`, `sourceRevisionId` = source's current published revision (`409 source_changed`), not archived → status `approved`, draft linkage = approval source = `sourceRevisionId`, `approved_draft_version = draft_version`, `approved_at/by`; audit. Repeat with same values = no-op |
| Publish | see §7                                                                                                      | Requires valid approval of the exact current version; records immutable provenance; outdated approval needs explicit `allowOutdatedTranslation`                                                                                                                                                                   |
| Detach  | `POST /locales/{id}/translation/detach`                                                                     | Status `original`, draft linkage and approval cleared; already-published revisions keep their provenance until replaced                                                                                                                                                                                           |

**Owner scenario (correction 2) — behaviour by design:** H5 published → E3 published with
provenance H5 → H6 published → `published_translation_freshness(en).is_outdated = 1` → editor
edits the English draft, approves it against H6 → **E3 is still outdated** (provenance is
immutable; approval only touched draft-level columns) → English publish creates E4 with
provenance H6 → fresh.

**Future AI hook (no provider):** server primitive `applyTranslationDraft(db, { localeId,
expectedDraftVersion, requestId, content, sourceRevisionId, actorId, now })` →
`before_translation` checkpoint + CAS replacement + review required; only on explicit human
action; tested with a fake translator. A `translation_proposals` table for asynchronous AI
results is recommended for the AI milestone (deferred).

---

## 9. Authorization, security, media

**Layers:** guard (2FA session, role from D1, same-origin non-GET, no-store/noindex) → route table
permission → `authorize()` → runtime validation → CAS-guarded SQL. Unknown path 404, wrong
method 405 with `Allow`.

| Operation                                                                             | Permission                | Admin | Editor |
| ------------------------------------------------------------------------------------- | ------------------------- | ----- | ------ |
| Read documents, drafts, revisions, categories                                         | `content.edit`            | ✓     | ✓      |
| Create document/locale, save draft (incl. article `categoryIds`), checkpoint, restore | `content.edit`            | ✓     | ✓      |
| Change route of a never-published locale                                              | `content.edit`            | ✓     | ✓      |
| Publish / unpublish a locale                                                          | `content.publish`         | ✓     | ✓      |
| Category definitions: create, update, archive, unarchive                              | `content.publish`         | ✓     | ✓      |
| Archive / unarchive document                                                          | `content.archive`         | ✓     | ✓      |
| Approve / detach translation                                                          | `translations.review`     | ✓     | ✓      |
| Media upload / library                                                                | `media.manage` — deferred | —     | —      |

**Security:** public isolation via `public.ts` only; exact-key strict schemas, size limits, ID
pattern `^[A-Za-z0-9-]{1,64}$`, NFC slugs, JSON content type required; stable error codes, no
SQL/stack/content in responses; logs contain error names/codes only. Audit events (`actor_id =
users.id`, no content): `document.create`, `document_locale.create`, `document.publish`,
`document.unpublish`, `revision.checkpoint` (manual), `revision.restore`, `revision.prune`,
`document.archive`, `document.unarchive`, `document_locale.route_change`, `translation.approve`
(draft version + source), `translation.detach`, `category.create|update|archive|unarchive`.
Autosaves are not audited individually.

**Media (correction 9):** `media_assets` rows can exist without any deliverable file (no R2, no
delivery route). Therefore in ORPA-004:

- Drafts may contain `MediaRef`s (structure-validated) so the content format is stable for the
  editor.
- `src/server/content/media.ts#resolveMediaDelivery(db, ids)` returns "not deliverable" for every
  id (a D1 row is **not** sufficient). Publish validation rejects **any** media reference
  (`seo.image`, `coverImage`, `icon`, hero/imageText images, rich-text `image`) with issue
  `media_unavailable` — consequently `imageText` sections and image blocks cannot be published yet.
- The renderer never emits `<img>`, URLs, object keys, or media ids for unresolved media (defense
  in depth; component-tested).
- The media milestone replaces the gate with per-asset readiness (object present in R2 + a ready
  state + a delivery route) without changing the content format.

---

## 10. API contract (`/api/admin/content/*`, one thin route `[...path].ts`)

Common: JSON; guard headers (`no-store`); errors 400 `invalid_request`, 401 `session_expired`,
403 `forbidden`, 404 `not_found`, 405, 413, 422 `invalid_content`, 429 `rate_limited`, 500, 503.

| #   | Method & path                                                         | Perm    | Request                                                            | Success                                                                                                                                                                                                                                                                                                                                                                                                       | Specific errors / idempotency                                                                                                                               |
| --- | --------------------------------------------------------------------- | ------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `GET /documents?type&archived=false\|true\|all&locale&q&cursor&limit` | edit    | query                                                              | `{ items: DocumentSummary[], nextCursor }`, keyset `(updated_at, id)`, limit ≤ 100                                                                                                                                                                                                                                                                                                                            | —                                                                                                                                                           |
| 2   | `POST /documents`                                                     | edit    | `{ id: uuid, type, locale, slug }`                                 | 201 `{ document }`                                                                                                                                                                                                                                                                                                                                                                                            | `route_taken`, `route_reserved`, 422 `invalid_route`; same `id` retry → 200                                                                                 |
| 3   | `GET /documents/{id}`                                                 | edit    | —                                                                  | `{ document, locales: LocaleSummary[], lastArchive }`                                                                                                                                                                                                                                                                                                                                                         | —                                                                                                                                                           |
| 4   | `POST /documents/{id}/locales`                                        | edit    | `{ id: uuid, locale, slug, translation?: { sourceLocale, mode } }` | 201 `{ locale }`                                                                                                                                                                                                                                                                                                                                                                                              | `locale_exists`, `source_not_published`, `route_taken`, `route_reserved`; `id` idempotent                                                                   |
| 5   | `POST /documents/{id}/archive` · `/unarchive`                         | archive | `{}`                                                               | `{ archived, changed }`                                                                                                                                                                                                                                                                                                                                                                                       | idempotent by state                                                                                                                                         |
| 6   | `GET /locales/{id}`                                                   | edit    | —                                                                  | `DraftResponse`: content (upgraded), `draftVersion`, `savedAt/By`, `routePath`, `routeLocked`, `published`, `hasUnpublishedChanges`, `archived`, `translation: { sourceLocale, draftSourceRevisionId, draftSourceIsCurrent, review: { state: 'required'\|'approved', approvedDraftVersion, approvedSourceRevisionId, approvedAt, approvedBy }, published: { sourceRevisionId, isOutdated } \| null } \| null` | —                                                                                                                                                           |
| 7   | `PUT /locales/{id}/draft`                                             | edit    | `{ baseVersion, saveId, content }`                                 | §6                                                                                                                                                                                                                                                                                                                                                                                                            | `draft_conflict`, `document_archived`, `idempotency_key_reused`                                                                                             |
| 8   | `PATCH /locales/{id}/route`                                           | edit    | `{ slug, expectedRoutePath }`                                      | `{ routePath, changed }`                                                                                                                                                                                                                                                                                                                                                                                      | 409 `route_locked` (ever published), `route_conflict`, `route_taken`, `route_reserved`, `document_archived`; requested = current → `changed: false` (§0b.2) |
| 9   | `POST /locales/{id}/publish`                                          | publish | `{ expectedDraftVersion, allowOutdatedTranslation?: boolean }`     | `{ revisionId, revisionNumber, publishedAt, alreadyPublished, translationOutdated }`                                                                                                                                                                                                                                                                                                                          | `draft_conflict`, `document_archived`, `translation_review_required`, `translation_outdated`, 422 (`media_unavailable`, categories); repeat = no-op         |
| 10  | `POST /locales/{id}/unpublish`                                        | publish | `{ expectedPublishedRevisionId }`                                  | `{ changed }`                                                                                                                                                                                                                                                                                                                                                                                                 | 409 `publication_conflict`; already unpublished → `changed: false` (§0b.1)                                                                                  |
| 11  | `POST /locales/{id}/checkpoints`                                      | edit    | `{ expectedDraftVersion }`                                         | 201/200 `{ revision }`                                                                                                                                                                                                                                                                                                                                                                                        | `draft_conflict`; captured version returned                                                                                                                 |
| 12  | `GET /locales/{id}/revisions?type&cursor&limit`                       | edit    | query                                                              | `{ items: RevisionSummary[] (id, number, type, reason, draftVersion, createdAt/By, restoredFrom, translationSourceRevisionId, isLive, wasLiveAtLastArchive), nextCursor }`                                                                                                                                                                                                                                    | —                                                                                                                                                           |
| 13  | `GET /locales/{id}/revisions/{revisionId}`                            | edit    | —                                                                  | `{ revision, content }` (upgraded)                                                                                                                                                                                                                                                                                                                                                                            | 404 if not this locale's                                                                                                                                    |
| 14  | `POST /locales/{id}/revisions/{revisionId}/restore`                   | edit    | `{ expectedDraftVersion, requestId: uuid }`                        | `{ draftVersion, restoredFromRevisionId }`                                                                                                                                                                                                                                                                                                                                                                    | `draft_conflict`, `document_archived`, `idempotency_key_reused`; replay                                                                                     |
| 15  | `POST /locales/{id}/translation/approve`                              | review  | `{ expectedDraftVersion, sourceRevisionId }`                       | `{ translation }`                                                                                                                                                                                                                                                                                                                                                                                             | `draft_conflict`, `source_changed`, `not_translation`, `document_archived`; repeat = no-op                                                                  |
| 16  | `POST /locales/{id}/translation/detach`                               | review  | `{}`                                                               | `{ translation: null }`                                                                                                                                                                                                                                                                                                                                                                                       | idempotent                                                                                                                                                  |
| 17  | `GET /categories`                                                     | edit    | —                                                                  | `{ items }`                                                                                                                                                                                                                                                                                                                                                                                                   | —                                                                                                                                                           |
| 18  | `POST /categories`                                                    | publish | `{ id: uuid, slugHe, slugEn, nameHe, nameEn, sortOrder }`          | 201 `{ category }`                                                                                                                                                                                                                                                                                                                                                                                            | `category_slug_taken`; `id` idempotent                                                                                                                      |
| 19  | `PATCH /categories/{id}`                                              | publish | partial                                                            | `{ category }`                                                                                                                                                                                                                                                                                                                                                                                                | `category_slug_taken`; last-write-wins, audited                                                                                                             |
| 20  | `POST /categories/{id}/archive` · `/unarchive`                        | publish | `{}`                                                               | `{ archived, changed }`                                                                                                                                                                                                                                                                                                                                                                                       | idempotent                                                                                                                                                  |

Removed vs Revision 1: `PUT /documents/{id}/categories` (assignments are versioned content).
**Public retrieval:** server functions only (`getPublishedByRoute`, `listPublished`); no public
JSON endpoint in ORPA-004. **Routing:** `/api/admin/content/` is protected by default and does not
collide with `/api/auth/[...all]`; never `src/fetch.ts`. URL rules (approved): page `/{locale}` or
`/{locale}/{slug}`, article `/{locale}/articles/{slug}`, practice area
`/{locale}/practice-areas/{slug}`; slug 1–80 chars of `a–z 0–9 -` and Hebrew letters, NFC.

---

## 11. Testing strategy (existing `verify` suites; no new scripts)

| Suite          | Coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit           | Validators (fixtures, Hebrew/emoji, strictness, limits, link schemes), draft vs publish levels, media gate in publish validation, `categoryIds` rules, canonical JSON (key-order independence), upgrade chain, routes/reserved, contract guards (no `ai_draft` in API types), route table = documented permission matrix, body reader                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Component      | `RichText`/`Sections` escaping, links `rel`, **no `<img>`/URL/id output for media refs**; `BaseLayout routes` canonical/hreflang/x-default/switcher                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `test:db`      | **migration**: 0003 on fresh DB and on 0001–0002+seed; columns, triggers, views, indexes; exact lists; legacy `translation_freshness` and all ORPA-002 tests unchanged and passing. **documents**: create, locale separation, list/pagination, client-id idempotency, reserved/taken routes. **drafts/idempotency**: CAS; lost-response replay; retry after newer save → 409, newer content intact, no success claim; same id + different content → 422, nothing written; concurrent identical duplicates → both 200 same version; concurrent different saves → one winner; archived refusal. **revisions**: 15-min auto checkpoint (injected `now`), manual idempotency, restore + `before_restore`, restore replay / same id other revision → 422, restore vs save race, retention 30 + every referenced kind, prune never fails a save, FK-coverage introspection. **publishing**: atomicity (test-only trigger aborts the audit insert → no revision, pointer unchanged), one-language publish, immutability, double publish no-op, publish vs save race, blocked on conflict/archive. **approval (corr. 1)**: approve v5 → publish ok; edit → v6 → publish `translation_review_required`, published unchanged; re-approve v6 → publish ok; approve vs save race never publishes unreviewed content; raw-SQL `approved` with mismatched version → trigger abort; legacy `approved` row without tuple → publish blocked (fail closed). **freshness (corr. 2)**: exact H5/E3/H6 scenario (approval without publication leaves E3 outdated); re-approval without content change + publish → fresh; changed draft after approval; source republish after approval → `translation_outdated` unless acknowledged → provenance recorded; provenance trigger rejects checkpoint/same-locale/cross-document/non-published sources; detach keeps published provenance. **routes (corr. 3, §0b.2)**: change before first publish ok; `route_locked` after publish, after unpublish, after archive/unarchive; publish vs route-change race; two concurrent route edits from the same `expectedRoutePath` → one 200, one `route_conflict`; retry of an applied change → `changed: false`. **unpublish (§0b.1)**: stale `expectedPublishedRevisionId` after a newer publish → `publication_conflict`, newer publication intact; concurrent publish/unpublish in both orders; repeated unpublish idempotent. **failed-CAS purity (§0b.3)**: for every write operation, a failed precondition leaves all content tables and `audit_events` unchanged and returns non-2xx. **categories (corr. 4)**: draft assignment invisible publicly until publish; he/en independent; publish rejects unknown/archived categories; `listPublished` filters on published snapshot only; unpublish/archive removes from listings; archived category hidden. **archive (corr. 7)**: pointers cleared, writes refused, unarchive does not republish, restore previously-live revision with differing draft → checkpoint preserved → explicit publish creates new revision with equal content; `lastArchive` reported. **media (corr. 9)**: draft with `MediaRef` saves; publish → `media_unavailable` even when the `media_assets` row exists. **authz/http**: matrix per role, 401/403, forged inputs ignored, content types, oversize, unknown route/method, no content echoed |
| `test:build`   | Catch-all on demand; reserved list = prerendered pages; no server content code/secrets in `dist/client`; `_redirects` unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `test:runtime` | Editor E2E on `astro preview`: create → save → public 404 → publish → **200 on next request** with `Cache-Control: no-store`, correct canonical/hreflang → newer draft → public unchanged → archive → 404 (`no-store`) → unarchive → still 404 → publish → 200; route PATCH after publish → 409; anonymous 401; cross-origin PUT 403; Hebrew slug; `/he/x/` 301; `/fr/x`, `/api/unknown`, `/admin/unknown` 404; `_astro/*` asset headers unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Regression     | Existing 201 + 152 + 22 + 27 tests stay green (seed-dependent expectations updated, documented)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

---

## 12. Implementation milestones (each: `npm run verify` green → one local commit, no push)

| Step                                            | Goal                                                                                                                                                                                                                                                                                                                          | Key files                                                                                                                   | Schema | Tests / acceptance                                                                               | Docs                                                                                              | Depends  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | -------- |
| **0. Baseline & record**                        | `npm ci`, baseline verify; save this plan as `docs/ORPA-004_PLAN.md`; rewrite TASKS ORPA-004 checklist; status In Progress; re-check D1 limits                                                                                                                                                                                | docs                                                                                                                        | —      | baseline exit 0 recorded                                                                         | HANDOFF, TASKS, plan                                                                              | approval |
| **1. Spike: public route + D1 batch semantics** | `[locale]/[...slug].astro` coexists with prerendered placeholders; i18n + guard public pattern; Hebrew params; 404 paths; `no-store` header reaches the client in preview; on Miniflare D1: per-statement `meta.changes` in batch results, whole-batch rollback on any statement error (§0b.3) (throwaway, findings recorded) | temp, removed                                                                                                               | —      | dev + preview + D1 checks recorded                                                               | HANDOFF                                                                                           | 0        |
| **2. Content model library**                    | Types, validators, rich text, routes, canonical JSON, upgrade chain, contract skeleton, media publish gate rule                                                                                                                                                                                                               | `src/lib/content/*`                                                                                                         | —      | unit suite; lint keeps it free of server imports                                                 | HANDOFF decisions                                                                                 | 0        |
| **3. Migration 0003 + seed**                    | First verify `ADD COLUMN` + CHECK/REFERENCES on Miniflare; then columns, triggers, views, indexes; `schema.ts`; seed v1 + approval + provenance; inspect/verify SQL                                                                                                                                                           | `migrations/0003_content_engine.sql`, `src/server/db/schema.ts`, `db/seed/development.sql`, `db/queries/*`                  | 0003   | migration tests, ORPA-002 suites untouched and green, `db:reset:local` + `db:verify:local` clean | DATABASE.md, HANDOFF                                                                              | 2        |
| **4. API skeleton + documents**                 | Route table, http helpers, audit builder, rate limit, create/list/get document & locale                                                                                                                                                                                                                                       | `handler.ts`, `http.ts`, `audit.ts`, `documents.ts`, `[...path].ts`                                                         | —      | documents, authz, http suites                                                                    | src/server/README, HANDOFF                                                                        | 3        |
| **5. Drafts/autosave**                          | CAS save, replay/idempotency classification, auto checkpoint, prune                                                                                                                                                                                                                                                           | `drafts.ts`, `revisions.ts`                                                                                                 | —      | drafts/idempotency + retention                                                                   | DATABASE lifecycle                                                                                | 4        |
| **6. Revisions & restore**                      | Manual checkpoint, list/get, restore (+ replay)                                                                                                                                                                                                                                                                               | `revisions.ts`                                                                                                              | —      | revisions suite                                                                                  | —                                                                                                 | 5        |
| **7. Publishing, archive, routes**              | Publish (with provenance + outdated ack), unpublish, archive/unarchive (+ `lastArchive`), route change with lock                                                                                                                                                                                                              | `publishing.ts`                                                                                                             | —      | publishing, archive, routes suites                                                               | DATABASE, HANDOFF                                                                                 | 5        |
| **8. Translations**                             | Start/approve/detach, version-bound approval, publish gating, freshness (both views) in responses, `applyTranslationDraft`                                                                                                                                                                                                    | `translations.ts`                                                                                                           | —      | approval + freshness suites                                                                      | DATABASE translation section                                                                      | 7        |
| **9. Categories**                               | Definitions CRUD; `categoryIds` publish validation; `listPublished` filtering                                                                                                                                                                                                                                                 | `categories.ts`, `public.ts`                                                                                                | —      | categories suite                                                                                 | —                                                                                                 | 7        |
| **10. Public delivery (C1)**                    | `public.ts`, catch-all page (`no-store`), renderers with media gate, `BaseLayout routes`, `access.ts` public pattern, reserved-route build test                                                                                                                                                                               | `src/pages/[locale]/[...slug].astro`, `src/components/content/*`, `BaseLayout.astro`, `LanguageSwitcher.astro`, `access.ts` | —      | public, component, build, runtime E2E                                                            | AGENTS (prerender + public-route rules), HANDOFF decisions/URL table, FRONTEND_GUIDELINES wording | 7, 8, 9  |
| **11. Close-out**                               | Full verify, secret scan, docs reconciliation, ORPA-005 cutover plan in HANDOFF, owner manual-check list                                                                                                                                                                                                                      | docs                                                                                                                        | —      | verify exit 0, exact results recorded                                                            | all docs, README                                                                                  | 1–10     |

**Deferred:** R2 uploads, media library, per-asset media readiness (media milestone); AI provider

- `translation_proposals` (AI milestone); preview route, inline editing, presence, document-reference
  links (ORPA-006); published URL renaming + atomic 301s + Wix map (ORPA-007); home/about cutover,
  listing pages, search, sitemap (ORPA-005); edge caching, D1 location/replication (ORPA-008);
  dropping `document_categories` (needs owner approval); `site_settings` editing (ORPA-006).

---

## 13. Remaining risks and unresolved points

- **Redundant approval bookkeeping:** `translation_status = 'approved'` is a projection of the
  authoritative version match. The trigger is scoped to approval-relevant columns so ORPA-002
  schema tests (which insert `approved` rows without a tuple and update other columns) keep
  passing; a raw-SQL change of only `translation_source_revision_id` on an approved row would not
  fire it — the publish statement re-checks equality, so this fails closed.
- **Legacy rows** (`approved` without a tuple, translation linkage to a checkpoint, published
  translations without provenance) exist only in old local DBs/tests; new code treats them as
  review-required/not-in-published-view. `verify.sql` reports them.
- **ID-based freshness:** republishing identical content (after unarchive/restore) creates a new
  source revision id, so translations show outdated until re-approved and republished.
- **Route lock is stricter than "currently published"** (any past publication locks the URL) — my
  interpretation of correction 3; easy to relax to "currently published" if preferred.
- **No images can be published in ORPA-004** (global media gate); image-dependent sections wait for
  the media milestone.
- **Two category concepts coexist** until `document_categories` is dropped with approval.
- **Public uptime and latency depend on Worker + D1** for CMS pages; `no-store` means every view
  invokes the Worker (well within expected traffic; caching is a future decision).
- **Workers CPU:** SSR cost to be measured with the existing sign-in benchmark (ORPA-008).
- **No interactive transactions:** every write path must follow the CAS-in-batch pattern (tested).
- **`ADD COLUMN` with CHECK/REFERENCES on STRICT tables** must be confirmed on Miniflare first in
  Step 3; if any form is rejected, fall back to trigger-enforced checks (still additive).
- **Schema evolution:** upgrade functions must be kept for every historical version.
- **`astro/zod` coupling** to Astro upgrades.

---

## 14. Decisions

**Approved by the owner (2026-11-27):**

1. C1 hybrid delivery (static assets/pages + on-demand CMS routes).
2. Minimal public renderer in ORPA-004 to prove end-to-end publishing.
3. Archive clears publication pointers; unarchive never republishes.
4. ASCII type segments `/articles/`, `/practice-areas/`; Hebrew or ASCII slugs.
5. Published route renaming deferred until redirect support exists.
6. `astro/zod` for runtime validation (export verified in the installed Astro).
7. R2 uploads and AI translation generation deferred.
8. `ai_draft` reused as "review required", neutral naming in API/UI, compromise documented.
9. Single-locale unpublish supported.
10. One local commit per independently verified milestone.
11. Generous per-user write rate limit that does not disrupt autosave.
12. `content.publish` for category administration; assignments obey publication boundaries.
13. Public CMS HTML `Cache-Control: no-store`; no edge caching/purging in ORPA-004.

**Introduced by this revision — confirm at final review (recommended defaults):**

- a. Route lock applies once a locale has **ever** been published (vs. only while published).
- b. Freshness views are **added** (`draft_translation_freshness`, `published_translation_freshness`);
  the 0001 `translation_freshness` view is kept unchanged rather than dropped/recreated.
- c. Category assignments stored in article content (`categoryIds`); `document_categories`
  deprecated, not dropped; `json_each` filtering, projection table only if measured necessary.
- d. Publishing a translation approved against a superseded source requires explicit
  `allowOutdatedTranslation: true`.
- e. Single last-request id + canonical-content comparison for idempotency (no idempotency table).
- f. ORPA-004 media gate rejects every media reference at publish.
- g. Content stored as canonical JSON (sorted keys).

---

## 15. Acceptance criteria

- [x] 0003 is additive (no drops/rebuilds), applies to fresh and existing (0001–0002 + seed) DBs; 0001/0002 unchanged; ORPA-002/003 tests pass unchanged except documented seed expectations; `db:verify:local` clean.
      **Verified** — `content-migration` (fresh DB and 0001–0002 + seed), `migrations.test.ts` exact lists; `git diff 072630a HEAD -- migrations` adds only 0003; `db:verify:local` clean (`quick_check` ok, 13 empty checks) on the owner's database after manual acceptance.
- [x] Documents of all three types; he/en locales independent in draft, version, approval, publication, route.
      **Verified** — `content-documents`, `content-publishing`, `content-translations`; owner scenarios.
- [x] Autosave: CAS; no silent overwrite; structured 409; lost-response replay; retries never overwrite newer content or claim an older payload is current; key reuse with other content rejected; network errors never reported as saved; published revision unaffected by drafts.
      **Verified (server side)** — `content-drafts` (18 tests: CAS, 409, replay, key reuse, concurrent saves); owner CAS-conflict scenarios. The client-side clauses (one write in flight, "saved" only after a matching 200) are the documented client contract of §6 for the editor UI (ORPA-006) — deferred by the specification, not implemented here.
- [x] Auto checkpoints ≤ every ~15 min of activity; manual checkpoints idempotent; retention keeps ≥ 30 newest + all referenced; published revisions never deleted; pruning never fails a user operation.
      **Verified** — `content-drafts` (15-minute rule, retention 30 + referenced, FK-coverage introspection), `content-revisions` (manual checkpoint idempotency), published-revision trigger in `content-migration`.
- [x] Publishing is atomic, copies the stored draft at the expected version, creates a new immutable revision, moves only that locale's pointer, is idempotent, and is blocked by conflicts, archive, missing/invalid approval, unacknowledged outdated approval, and unresolvable media.
      **Verified** — `content-publishing` (atomicity, one-locale publish, idempotency, conflicts, archive, `media_unavailable`), `content-translations` (approval gating); owner publish scenarios.
- [x] Translation approval binds to the exact draft version and the source published revision; any later edit requires re-approval; approval and save are concurrency-safe.
      **Verified** — `content-translations` ("version-bound approval": exact version, edit invalidates, approve/save race, legacy fail-closed), trigger tests in `content-migration`.
- [x] Published translation freshness derives only from the immutable provenance of the currently published revision; approving an unpublished draft never changes it (H5/E3/H6 scenario passes).
      **Verified** — `content-translations` H5/E3/H6 scenario and the closure tests "unpublishing the source of a published translation" (source unpublished → English stays live and is reported outdated; source republished → still outdated until re-approved and republished).
- [x] Route changes allowed only for never-published locales, with `expectedRoutePath` CAS (`409 route_conflict`); `409 route_locked` otherwise; canonical policy unchanged.
      **Verified** — `content-archive-routes` (`route_conflict`, `route_locked` after publish/unpublish/archive, concurrent edits, route vs publish race).
- [x] Unpublish requires `expectedPublishedRevisionId`; a newer publication is never cancelled (`409 publication_conflict`); repeated unpublish is idempotent.
      **Verified** — `content-publishing` "unpublishing" (stale `publication_conflict`, repeated, racing) plus the closure tests for a stale source unpublish.
- [x] Every compare-and-set checks that its intended change occurred; a failed CAS never returns success, writes an audit event, or modifies anything (verified on local D1).
      **Verified** — before/after `snapshotContent` equality in the conflict tests across the `content-*` D1 suites (Miniflare D1 batch semantics, spike recorded in HANDOFF).
- [x] HANDOFF/TASKS record that public pages with images need operational media delivery before ORPA-005 completes, with a reassessment before ORPA-005 starts.
      **Verified** — HANDOFF Open Issues (media dependency) and TASKS (ORPA-005 checklist) both record it with the reassessment-before-ORPA-005 requirement.
- [x] Category assignments become public only via an explicit publish, independently per language; listings filter on published snapshots; definitions managed with `content.publish`.
      **Verified** — `content-categories` (draft assignments invisible, he/en independent, unknown/archived categories rejected, listings from published snapshots).
- [x] Restore creates a new draft version (upgraded) without changing history or publication; archive hides content and keeps history; unarchive never republishes; a previously live revision can be restored and deliberately republished.
      **Verified** — `content-revisions` (restore), `content-archive-routes` (archive keeps history; unarchive does not republish; restore the live revision, then publish).
- [x] Public delivery: published changes visible on the next request without build/deploy; `Cache-Control: no-store`; drafts/checkpoints/unpublished/archived never served; canonical/hreflang from published locales; reserved static routes protected; no media rendered without delivery.
      **Verified** — `tests/runtime/content.test.ts` (next-request visibility, `no-store`, unpublished/archived 404, canonical/hreflang), `ContentPage.test.ts` (no media output, published-only alternates), `tests/build/output.test.ts` (reserved routes = prerendered pages); owner scenarios.
- [x] All admin content endpoints require a 2FA session + documented permission; cross-origin writes 403; stable error codes; no sensitive data in errors/logs; significant changes audited.
      **Verified** — `content-http` (permission matrix, denied states, real 2FA session), runtime anonymous 401 and cross-origin 403, audit assertions in the operation suites. Editor and Administrator hold identical content permissions by design, so role differences are untested (nonblocking follow-up).
- [x] `npm run verify` passes with exact results recorded; no secrets committed; nothing pushed/deployed; no remote Cloudflare resources.
      **Verified** — closure run of `npm run verify`: exit 0 (see HANDOFF → Verification & Quality → ORPA-004 results); `git remote -v` empty, nothing pushed; nothing deployed; no Cloudflare resources; secret scan clean.
- [x] AGENTS.md, HANDOFF.md (incl. ORPA-005 cutover plan), TASKS.md, DATABASE.md, FRONTEND_GUIDELINES.md (wording), README.md, `src/server/README.md` match the code.
      **Verified** — AGENTS.md, HANDOFF.md (incl. ORPA-005 cutover plan, decisions 24–33), TASKS.md, DATABASE.md, FRONTEND_GUIDELINES.md, README.md, `src/server/README.md` updated and reconciled again at closure.

## Verification

`npm run verify` after every step (format → lint → cf-typegen:check → check → unit/component →
test:db → build → test:build → test:runtime); `npm run db:reset:local` → `db:inspect:local` /
`db:verify:local`; manual `astro dev` + `astro preview` walkthrough (create → autosave → publish →
visible → edit → approve → archive → restore) recorded in HANDOFF; owner browser checks listed,
never claimed by an agent.

Sources (§3): developers.cloudflare.com/workers/cache/ and /workers/cache/purge/;
docs.astro.build/en/guides/caching/; installed `astro@7.4.13` and `@astrojs/cloudflare@14.4.9`
source.
