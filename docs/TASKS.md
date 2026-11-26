# TASKS.md — Master Development Checklist

Legend: `[ ]` incomplete · `[x]` verified complete (acceptance criteria actually checked) ·
Status values: **Not Started / In Progress / Blocked / Partial / Completed**.

> The task IDs below are planning identifiers. They are **not** authorization to implement a task.
> Each task starts only when the project owner explicitly assigns it.

| ID       | Title                            | Status      | Depends on     |
| -------- | -------------------------------- | ----------- | -------------- |
| ORPA-001 | Project Foundation               | Completed   | —              |
| ORPA-002 | Cloudflare Runtime & Database    | Completed   | ORPA-001       |
| ORPA-003 | Authentication & Authorization   | Not Started | ORPA-002       |
| ORPA-004 | Content Management Engine        | Not Started | ORPA-002, 003  |
| ORPA-005 | Public Website                   | Not Started | ORPA-004       |
| ORPA-006 | Admin Dashboard & Inline Editing | Not Started | ORPA-003, 004  |
| ORPA-007 | Integrations & Wix Migration     | Not Started | ORPA-004, 005  |
| ORPA-008 | QA, Staging & Production Launch  | Not Started | ORPA-001 … 007 |

---

## ORPA-001 — Project Foundation

**Status:** Completed (2026-11-26) · **Accepted by the owner** (2026-11-26, after manual browser
testing)
**Dependencies:** none
**Goal:** Clean, maintainable development foundation. No CMS, database, auth, Cloudflare
resources, or deployment.

### Subtasks

- [x] Inspect working directory (empty, no conflicts) and record findings
- [x] Upgrade local Node.js to 24 LTS (Astro 7 requires ≥ 22.23.4) — `node --version` → v24.22.3
- [x] Initialize local git repository (`main`)
- [x] Create `AGENTS.md`, `CLAUDE.md`, `docs/HANDOFF.md`, `docs/TASKS.md`
- [x] Create `package.json` and install dependencies (7-day release cooldown) — 0 vulnerabilities
- [x] Configure Astro (TypeScript, React, Tailwind CSS 4, i18n routing)
- [x] TypeScript strict mode (`astro/tsconfigs/strict` + `noUncheckedIndexedAccess`)
- [x] ESLint (flat config: JS, TypeScript, Astro, React Hooks)
- [x] Prettier (+ Astro and Tailwind plugins)
- [x] Astro diagnostics (`astro check` via `@astrojs/check`)
- [x] Vitest testing infrastructure (unit, component, build-output suites)
- [x] `.gitignore`, `.gitattributes`, `.editorconfig`, `.env.example`, `.node-version`
- [x] i18n: `src/i18n` config, dictionaries, helpers
- [x] Shared `BaseLayout` with correct `lang` / `dir`
- [x] Header, footer, language switcher (accessible baseline)
- [x] Placeholder pages: `/he`, `/en`, `/he/about`, `/en/about`
- [x] Root `/` → redirect to `/he` with visible language-selection links
- [x] React island placeholder — server render + island script verified by the agent;
      **in-browser click verified manually by the owner on 2026-11-26** (button and language
      switching work)
- [x] Folder structure prepared for Cloudflare (`src/server/`, `src/pages/api/`) — no resources
- [x] README with Windows setup and recovery instructions
- [x] Verification: format, lint, type check, tests, build, build-output tests
- [x] Verification: dev server and preview HTTP checks
- [x] Secret scan; confirm no credentials committed
- [x] Final documentation update
- [x] Local git commit on `main` (no push) — this file is part of the commit
      `chore: ORPA-001 project foundation`; get the hash with `git log`

### Acceptance criteria

- [x] The website starts locally (`npm run dev`) — dev server answered on :4321
- [x] `/he` renders a basic Hebrew RTL page — 200, `<html lang="he" dir="rtl">`
- [x] `/en` renders a basic English LTR page — 200, `<html lang="en" dir="ltr">`
- [x] Navigation between languages works — switcher links `/he`↔`/en`, `/he/about`↔`/en/about`;
      all targets return 200 (dev and preview)
- [x] Type checking passes — `astro check`: 0 errors, 0 warnings, 0 hints
- [x] Linting passes — `eslint .`: no findings
- [x] Tests pass — 29/29 unit+component, 12/12 build-output
- [x] Production build succeeds — 5 pages
- [x] Project structure is organized — see `docs/HANDOFF.md` → Architecture & Codebase
- [x] `AGENTS.md` exists and contains persistent agent instructions
- [x] `docs/HANDOFF.md` accurately describes the project and its current state
- [x] `docs/TASKS.md` contains the roadmap and detailed ORPA-001 checklist
- [x] Documentation includes setup and recovery instructions — `README.md`, `docs/HANDOFF.md`
- [x] No production services are required for local execution — static build, no env vars
- [x] No credentials are committed — secret scan clean; `.env*`/`.dev.vars*` git-ignored

### Tests required

- Unit: locale helpers, direction mapping, path normalization, dictionary parity
- Component: layout renders correct `lang`/`dir`; language switcher targets; React island output
- Build output: generated HTML for `/`, `/he`, `/en`, `/he/about`, `/en/about`
- Manual/HTTP: dev server and preview respond 200 with correct attributes

### Verification results (2026-11-26, Node 24.22.3, Windows 11)

| Command / check                                                     | Result                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------ |
| `npm run format:check`                                              | Pass — "All matched files use Prettier code style!"          |
| `npm run lint`                                                      | Pass — no output (0 problems)                                |
| `npm run check`                                                     | Pass — 20 files, 0 errors / 0 warnings / 0 hints             |
| `npm test`                                                          | Pass — 3 files, 29/29 tests                                  |
| `npm run build`                                                     | Pass — 5 pages (`index`, `he`, `en`, `he/about`, `en/about`) |
| `npm run test:build`                                                | Pass — 1 file, 12/12 tests                                   |
| `npm run verify` (all of the above)                                 | Pass — exit code 0                                           |
| Dev server HTTP checks (:4321)                                      | Pass — 5/5 routes 200 with expected `lang`/`dir`/links       |
| Preview server HTTP checks (:4322)                                  | Pass — 5/5 routes 200 with expected `lang`/`dir`/links       |
| Secret scan (rg, excl. node_modules/dist)                           | Clean — only docs wording, variable names, package names     |
| `git check-ignore` on `.env`, `.dev.vars`, `dist/`, `node_modules/` | All ignored                                                  |

The first `npm run verify` run failed at `format:check` (one hand-edited file not formatted);
fixed with `prettier --write`, then the full run passed.

### Outstanding issues

- ~~React island hydration not exercised in a real browser~~ — resolved: owner verified the demo
  button and language switching manually on 2026-11-26.
- Trailing-slash URLs (`/he/`) returned 404 in ORPA-001 dev and preview. Owner decision
  (2026-11-26): slash variants of public pages redirect with 301 — handled in ORPA-002.
- Root `/` meta refresh — owner decision (2026-11-26): HTTP 302 to `/he` — handled in ORPA-002.
- No accessibility linter (`eslint-plugin-jsx-a11y` lacks ESLint 10 support) — pending work.
- No custom 404 page yet (ORPA-005).

---

## ORPA-002 — Cloudflare Runtime & Database Foundation

**Status:** Completed (2026-11-26) — awaiting owner review · **Dependencies:** ORPA-001
**Goal:** Cloudflare Workers runtime, a working **local** D1 database with versioned migrations,
and a small typed server-only data-access layer. No CMS functionality, auth, admin, R2, remote
resources, push, or deploy.

**Owner adjustments to the plan (2026-11-26):** (1) trailing-slash 301s only for public page URLs
— no blanket rules for `/api/*`; document dev/preview/production differences; (2) a translation
is outdated when the source locale's **published revision** changes, not when its draft changes —
track the immutable source revision; (3) route paths must respect locale boundaries (`/hello` is
not a Hebrew route; `/he/about/` is not canonical).

### Subtasks

- [x] Step 0: read docs, `git status`, baseline `npm run verify` (pass, exit 0)
- [x] Record ORPA-001 owner acceptance and URL decisions (`HANDOFF.md`, this file)
- [x] Install `@astrojs/cloudflare` 14.4.9 + `wrangler` 4.163.0 (pinned to the version the
      adapter's `@cloudflare/vite-plugin` 1.70.0 pins, so CLI and runtime share one workerd);
      `npm audit`: 0 vulnerabilities
- [x] Configure adapter (`session: false`, `imageService: 'passthrough'`), root 302 redirect —
      build passes; `dist/server/wrangler.json` has only `DB` (no KV, no Images)
- [x] `wrangler.jsonc` with local D1 binding `DB` — no `database_id` needed locally (verified with
      `wrangler d1 migrations apply DB --local --persist-to <scratch dir>`)
- [x] `wrangler types` → `worker-configuration.d.ts` (workerd 1.20261116.1, compat 2026-11-16)
- [x] Locale-scoped trailing-slash 301 rules (build-generated `_redirects`) — verified in
      `astro preview` (see Verification results)
- [x] Migration `0001_initial_schema.sql` (8 tables, constraints, 8 indexes, 5 triggers, 1 view)
      — applies cleanly to fresh databases (23 statements)
- [x] Local DB scripts (migrate, list, seed, inspect, verify, query, reset) — all `--local`
- [x] Development-only seed dataset (`db/seed/development.sql`, fake `dev-` data)
- [x] Server-only data-access layer in `src/server/db/` + health handler
- [x] Read-only endpoint `GET /api/health`
- [x] ESLint guard: React components cannot import `@/server/*` or `cloudflare:workers`
      (verified with a temporary probe file: 2 errors reported; probe deleted)
- [x] Unit tests (binding validation, JSON helpers, health handler, redirect rules)
- [x] D1 integration tests (`npm run test:db`)
- [x] Build-output tests updated for the Cloudflare output layout
- [x] Runtime tests against `astro preview` (`npm run test:runtime`)
- [x] `npm run verify` extended and passing
- [x] Manual dev + preview runtime checks recorded (`HANDOFF.md` → URL behaviour by environment)
- [x] Docs: `AGENTS.md`, `HANDOFF.md`, `TASKS.md`, new `DATABASE.md`, `README.md`
- [x] Secret scan (rg for keys/tokens/passwords/UUID-like IDs, excluding node_modules, dist,
      .wrangler, lockfile, generated types): no matches. `git check-ignore`: `.wrangler/`, `dist/`,
      `.dev.vars`, `.env`, `*.sqlite`, `*.db` ignored.
- [x] Single local commit on `main` (no push) — this file is part of the commit
      `feat: ORPA-002 cloudflare and database foundation`; get the hash with `git log`

### Acceptance criteria

- [x] Existing ORPA-001 tests still pass — 29/29 unit/component + all 12 original build-output
      assertions (paths moved to `dist/client/`; root check replaced by the 302 checks)
- [x] D1 migrations run successfully against a fresh local database — every `test:db` file
      applies them to a new temp database; re-applying is a no-op
- [x] Schema has the expected tables and constraints — 8 STRICT tables, indexes, triggers, view,
      composite foreign keys, all `ON DELETE RESTRICT` (`migrations.test.ts`)
- [x] Unique document + locale constraint works (`constraints.test.ts`)
- [x] Duplicate route paths are rejected, also across documents
- [x] Invalid locale values are rejected (`fr`, `HE`, `he-IL`, empty)
- [x] Route paths respect locale boundaries and the no-trailing-slash convention — `/he`,
      `/he/about`, `/en/articles/example`, `/he/אודות` accepted; `/hello` (as Hebrew),
      `/he/about/`, `/en/about` (as Hebrew), `/HE/about`, `//`, `?`, `#`, space rejected;
      `localizePath()` output accepted for every locale
- [x] Foreign key constraints are enforced — missing document/locale/category, publishing a
      revision of another locale, cross-locale restore source, cross-document translation source
- [x] JSON content is stored and read correctly — nested Hebrew/emoji/number/boolean/null round
      trip; non-object and invalid JSON rejected
- [x] Immutable revision snapshots are represented correctly — UPDATE blocked, published DELETE
      blocked, restore adds a checkpoint and leaves history unchanged
- [x] Translation freshness follows the source's published revision, not its draft
      (`translations.test.ts`: autosaves/checkpoints keep it current; a new published source
      revision makes it outdated while the translation row stays byte-for-byte unchanged)
- [x] The local read-only API endpoint works — 200 in `test:runtime` (preview), in `test:db`
      (real D1), manually in `astro dev`; 503 paths unit-tested
- [x] Existing `/he` and `/en` routes still function (build, runtime, dev)
- [x] Existing language-switching behaviour is preserved (switcher links in build + runtime tests)
- [x] `/` → 302 `/he`; public trailing-slash URLs → 301 (preview); no `/api` rule in
      `_redirects` (API slashes handled by Astro core: GET 301, POST 308)
- [x] `npm run verify` passes and includes the new checks
- [x] No remote Cloudflare resources created (only `--local` commands were run; no login, no
      deploy, no `d1 create`); no credentials or local DB files committed (secret scan clean,
      staged file list reviewed)

### Tests required

- Unit: redirect rule builder, D1 binding validation, JSON helpers, health handler (fake D1)
- D1 integration (`tests/db`, fresh temp DB per file): migrations, constraints, revisions,
  translations, data access
- Build output: `dist/client` pages, `_redirects`, `dist/server/wrangler.json` bindings
- Runtime (`tests/runtime`, `astro preview`): pages, language links, 302/301/308, `/api/health`

### Verification results (2026-11-26, Node 24.22.3, Windows 11)

| Command / check                           | Result                                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| Baseline `npm run verify` (before work)   | Pass — exit 0                                                             |
| `npm run format:check`                    | Pass                                                                      |
| `npm run lint`                            | Pass — 0 problems                                                         |
| `npm run cf-typegen:check`                | Pass — types up to date                                                   |
| `npm run check`                           | Pass — 42 files, 0 errors / 0 warnings / 0 hints                          |
| `npm test`                                | Pass — 6 files, 52/52                                                     |
| `npm run test:db`                         | Pass — 5 files, 97/97                                                     |
| `npm run build`                           | Pass — 4 prerendered pages + Worker                                       |
| `npm run test:build`                      | Pass — 18/18                                                              |
| `npm run test:runtime`                    | Pass — 14/14 (astro preview on workerd; process tree cleaned up)          |
| `npm run verify` (all of the above)       | Pass — exit 0                                                             |
| `npm run db:reset:local` → inspect/verify | Pass — 1 migration, seed loaded, `quick_check` ok, 0 invariant violations |
| Manual dev / preview HTTP checks          | Pass — see `HANDOFF.md` → URL behaviour by environment                    |

Failures along the way and their fixes are listed in `HANDOFF.md` → Verification & Quality.

### Outstanding issues

- `astro dev` answers `/` with 301 instead of 302 (Astro dev quirk for redirects to dynamic
  routes); preview/production use `_redirects` (302). Dev also returns 404 for `/he/` (no
  `_redirects` in dev). Documented; no action needed.
- Production behaviour is unverified (nothing deployed — by design).

## ORPA-003 — Authentication & Authorization

**Status:** Not Started · **Dependencies:** ORPA-002

- [ ] Verify Better Auth compatibility with Workers + D1
- [ ] Email/password login, two-factor authentication
- [ ] Roles: Administrator, Editor/Publisher
- [ ] Protect `/admin` and API routes

**Acceptance criteria (draft):** both roles can log in with 2FA; unauthorized access denied.
**Tests:** auth flow + permission tests. **Verification results:** — **Outstanding issues:** —

## ORPA-004 — Content Management Engine

**Status:** Not Started · **Dependencies:** ORPA-002, ORPA-003

- [ ] Content model for pages and articles (per-language)
- [ ] Draft autosave, manual publish, independent publishing per page and language
- [ ] Revision history and periodic recovery snapshots
- [ ] Archive / restore
- [ ] Tiptap rich-text storage format
- [ ] AI-assisted English translation drafts requiring human approval
- [ ] Media uploads to R2

**Acceptance criteria (draft):** draft→publish lifecycle works per language; revisions
restorable. **Tests:** lifecycle tests. **Verification results:** — **Outstanding issues:** —

## ORPA-005 — Public Website

**Status:** Not Started · **Dependencies:** ORPA-004

- [ ] Design system (Hebrew-capable typography, brand colors, logo)
- [ ] Hybrid scrolling homepage + dedicated content pages
- [ ] Blog: articles, categories, search
- [ ] SEO: metadata, hreflang, sitemap, structured data
- [ ] Accessibility audit (Israeli Standard IS 5568 / WCAG 2.x AA)
- [ ] Remove ORPA-001 placeholder content and `ReactIslandDemo`

**Acceptance criteria (draft):** responsive, accessible, bilingual pages rendered from CMS data.
**Tests:** component + e2e. **Verification results:** — **Outstanding issues:** —

## ORPA-006 — Admin Dashboard & Inline Editing

**Status:** Not Started · **Dependencies:** ORPA-003, ORPA-004

- [ ] `/admin` dashboard (responsive)
- [ ] Inline editing via side panel on public pages
- [ ] Tiptap article editor
- [ ] Revision browser, archive management

**Acceptance criteria (draft):** editors manage all content without code changes.
**Tests:** e2e editing flows. **Verification results:** — **Outstanding issues:** —

## ORPA-007 — Integrations & Wix Migration

**Status:** Not Started · **Dependencies:** ORPA-004, ORPA-005

- [ ] WhatsApp integration
- [ ] Contact / appointment-request form with email notifications (inquiries not stored in DB)
- [ ] Content migration from the existing Wix site
- [ ] URL redirect map from Wix URLs

**Acceptance criteria (draft):** form emails delivered; migrated content reviewed; redirects
tested. **Tests:** integration tests. **Verification results:** — **Outstanding issues:** —

## ORPA-008 — QA, Staging & Production Launch

**Status:** Not Started · **Dependencies:** ORPA-001 … ORPA-007

- [ ] Staging environment on Cloudflare (with approval)
- [ ] Full QA pass (functional, accessibility, performance, security)
- [ ] Production deployment and DNS cutover (with explicit approval)
- [ ] Backup / recovery procedures documented

**Acceptance criteria (draft):** owner sign-off on staging; production live on `orpadolev.com`.
**Tests:** full regression. **Verification results:** — **Outstanding issues:** —
