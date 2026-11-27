# TASKS.md — Master Development Checklist

Legend: `[ ]` incomplete · `[x]` verified complete (acceptance criteria actually checked) ·
Status values: **Not Started / In Progress / Blocked / Partial / Completed**.

> The task IDs below are planning identifiers. They are **not** authorization to implement a task.
> Each task starts only when the project owner explicitly assigns it.

| ID       | Title                            | Status      | Depends on     |
| -------- | -------------------------------- | ----------- | -------------- |
| ORPA-001 | Project Foundation               | Completed   | —              |
| ORPA-002 | Cloudflare Runtime & Database    | Completed   | ORPA-001       |
| ORPA-003 | Authentication & Authorization   | Completed   | ORPA-002       |
| ORPA-004 | Content Management Engine        | Completed   | ORPA-002, 003  |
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

**Status:** **COMPLETED — implementation, automated verification, and owner manual acceptance
passed** (implemented 2026-11-26; owner acceptance reported and closed 2026-11-27). Local
development only: not pushed, not deployed, no remote Cloudflare resources. **Not
production-ready** — see "Open release gates" below.
**Implementation commit:** `0c52ca0` · **Dependencies:** ORPA-002
**Goal:** email/password sign-in with mandatory TOTP 2FA and one-time recovery codes (Better
Auth on Workers + D1), roles `admin` / `editor`, a deny-by-default server authorization layer,
local-only account provisioning, and a minimal Hebrew admin UI. Local only — no deploy, no
remote resources, no content-management endpoints.

**Owner decisions/adjustments (2026-11-26):** 8-hour fixed sessions; Workers CPU risk of password
hashing documented with a required staging benchmark (never weaken parameters); recoverable TOTP
enrollment; no user-listing endpoint (minimal admin-only access check instead); D1 `batch()` is
atomic (only interactive transactions are unavailable); rate-limit keys are keyed HMACs.

### Subtasks

- [x] Step 0: read docs, `git status`, baseline `npm run verify` (pass, exit 0)
- [x] `docs/FRONTEND_GUIDELINES.md` created; `AGENTS.md` requires it for frontend work
- [x] Stack validation recorded in `docs/HANDOFF.md` → Authentication (ORPA-003)
- [x] Spike A — Better Auth on workerd: works; `node:crypto` scrypt in the bundle; 0.59 MiB gzip;
      ≈ 62 ms CPU per password hash locally → staging benchmark + Workers plan decision required
      before production (HANDOFF → Open Issues)
- [x] Spike B — Better Auth behaviour on D1: no schema drift; session assurance hook works;
      response shapes and logging recorded in HANDOFF
- [x] Spike C — config: deterministic types via `secrets.required`; preview reads
      `dist/server/.dev.vars`; temp persistence via `ORPA_D1_PERSIST_DIR`
- [x] Spike D — injected `/admin` routes render on demand; public pages unchanged
- [x] Dependencies installed (`better-auth` 1.7.26 exact, `uqr` 0.1.3, dev `happy-dom` 21.0.4);
      `npm audit` 0 vulnerabilities (justification in HANDOFF)
- [x] Migration `0002_auth_foundation.sql` (6 STRICT tables, 3 indexes) + schema mapping
      (`src/server/auth/schema.ts`) + `DATABASE.md` + `inspect.sql` / `verify.sql`
- [x] Server auth layer (`src/server/auth/`): config, roles, schema, auth, session, access, guard,
      handler, limiter, access-check, provisioning
- [x] Wiring: `wrangler.jsonc` (`secrets.required`, process.env flag) + regenerated types,
      `src/middleware.ts`, injected admin routes, `/api/auth/[...all]`, `/api/admin/access-check`
- [x] Local-only account CLI (`create`, `set-password`, `reset-two-factor`), covered end to end
      by `test:db` and used by the `test:runtime` harness
- [x] Minimal Hebrew admin UI: `/admin/login`, `/admin/2fa`, `/admin/2fa/setup` (local QR, manual
      key, recovery codes confirmed before verification), `/admin`, sign-out
- [x] Tests: unit (+118), component (+31: 27 happy-dom island tests + 4 `AdminLayout`), D1 (+55),
      runtime (+13), build-output (+4) — all passing
- [x] Manual checks: `astro dev` smoke test and `astro preview` spike over HTTP (agent, pass);
      in-browser acceptance **performed by the owner** and passed (HANDOFF → Authentication →
      Owner manual acceptance)
- [x] Docs (`AGENTS.md`, `HANDOFF.md`, `TASKS.md`, `DATABASE.md`, `FRONTEND_GUIDELINES.md`,
      README, env examples), secret scan, `npm run verify` (exit 0)
- [x] Single local commit on `main` (no push) — this file is part of the commit
      `feat: ORPA-003 authentication and authorization`; get the hash with `git log`

### Acceptance criteria

- [x] Existing ORPA-001 / ORPA-002 tests continue passing — 52 + 97 + 18 + 14 original tests all
      pass (ORPA-002's exact schema lists in `migrations.test.ts` were extended with 0002)
- [x] Auth migrations apply to a fresh local D1 — every `test:db` file; `db:reset:local`; Better
      Auth's own planner finds nothing missing (`auth-schema.test.ts`)
- [x] Public sign-up is blocked — 404 at the wrapper, 400 `EMAIL_PASSWORD_SIGN_UP_DISABLED` inside
      Better Auth; every non-allowlisted Better Auth endpoint answers 404 (`auth-security.test.ts`)
- [x] Login rejects invalid credentials — identical 401 for wrong password / unknown email, no
      cookies (`auth-flows`, runtime)
- [x] Login without completed 2FA cannot access protected admin resources — password-level
      session: pages → setup, admin API 403; password-only sessions from other devices stay
      powerless and are deleted on enrollment (`auth-flows`, `auth-security`, runtime)
- [x] Valid TOTP verification completes authentication (enrollment and sign-in challenge)
- [x] Invalid TOTP is rejected (401 `invalid_code`); 5 consecutive failures lock the account
- [x] Recovery codes work once only (D1 and runtime); abandoned-enrollment codes never work
- [x] Interrupted enrollment can be restarted securely (owner adjustment) — D1, runtime, and
      component tests (nothing in browser storage)
- [x] Anonymous users cannot access protected routes — pages 302 to sign-in, API 401, unknown
      on-demand routes protected by default
- [x] Editors cannot perform administrator-only actions — access-check 403; forged role headers,
      query, and cookies ignored; role escalation via `update-user` blocked at both layers
- [x] Administrators can access authorized routes — `/admin` 200, access-check 200
- [x] Expired and revoked sessions are rejected; tampered session cookies rejected
- [x] Logout invalidates the session — row deleted, replayed cookie rejected (D1, runtime)
- [x] Cookies and secrets handled securely — HttpOnly, SameSite=Strict, `Secure` + `__Secure-` on
      https; no tokens in bodies; TOTP secret and recovery codes encrypted at rest; no secrets in
      logs (captured during the full flow); rate-limit keys are HMACs; no secrets in `dist/client`
- [x] API authorization enforced on the server — guard + `authorize()`; role read from D1 on
      every request (a role change takes effect immediately)
- [x] Existing public pages and `/api/health` remain functional (build, runtime, dev)
- [x] Full authentication flow tested against the real local Workers + D1 runtime
      (`test:runtime` on `astro preview`, temporary D1, accounts created by the real CLI)
- [x] **Owner manual acceptance (browser)** — performed by the owner, separate from automated
      tests: Administrator and Editor accounts created; sign-in; TOTP enrollment with a real
      authenticator app; `/admin`; sign-out; sign-in again with TOTP; sign-in with a one-time
      recovery code; Editor restricted / Administrator allowed; `GET /api/admin/access-check`:
      admin 200, editor 403, anonymous 401 `{"error":"session_expired"}` (confirmed in Chrome
      DevTools → Network); desktop and mobile layout and interactions; keyboard navigation on
      desktop and mobile — all PASSED
- [x] Screen-reader testing and formal accessibility audit — **moved to the release gates**
      (not part of ORPA-003 acceptance; not performed)

### Verification results (2026-11-26, Node 24.22.3, Windows 11)

| Command / check                         | Result                                                 |
| --------------------------------------- | ------------------------------------------------------ |
| Baseline `npm run verify` (before work) | Pass — exit 0                                          |
| `npm run format:check` / `lint`         | Pass / Pass (0 problems)                               |
| `npm run cf-typegen:check`              | Pass                                                   |
| `npm run check`                         | Pass — 93 files, 0 errors / 0 warnings / 0 hints       |
| `npm test`                              | Pass — 17 files, 201/201                               |
| `npm run test:db`                       | Pass — 9 files, 152/152                                |
| `npm run build`                         | Pass                                                   |
| `npm run test:build`                    | Pass — 22/22                                           |
| `npm run test:runtime`                  | Pass — 2 files, 27/27                                  |
| `npm run verify` (all of the above)     | Pass — exit 0                                          |
| `npm audit`                             | 0 vulnerabilities                                      |
| Manual `astro dev` / `astro preview`    | HTTP flows pass (see HANDOFF → Verification & Quality) |

Failures along the way and their fixes: `docs/HANDOFF.md` → Verification & Quality.

### Owner manual acceptance — not covered

Not claimed as tested by the owner: screen readers, formal accessibility audit, manual re-use of a
used recovery code (covered by automated tests only), manual interrupted-enrollment restart
(automated tests only), and any staging/production environment.

### Open release gates (future work — not blockers for local development)

These stay open for the staging/release phase (ORPA-008); none is a task of ORPA-003.

- [ ] **Workers CPU:** Better Auth password hashing ≈ 62 ms CPU locally; Workers Free CPU limit
      needs evaluation → mandatory staging benchmark; **Cloudflare plan decision pending**
- [ ] TOTP replay protection within the accepted time window
- [ ] Recovery codes are encrypted rather than stored as one-way hashes
- [ ] Better Auth multi-step operations may lack transaction-level atomicity on D1
- [ ] Full Content Security Policy (CSP)
- [ ] Production secrets, account provisioning, monitoring, and deployment
- [ ] Full accessibility review including screen-reader testing (IS 5568 / WCAG 2.x AA)

Details: HANDOFF → Open Issues & Blockers and Authentication → Security limitations.

## ORPA-004 — Content Management Engine

**Status:** Completed and owner-accepted (2026-11-27) — implementation, automated verification,
and owner manual acceptance (22 scenarios, owner-reported) passed. Local only: not pushed, not
deployed, no Cloudflare production resources provisioned. ·
**Dependencies:** ORPA-002, ORPA-003 · **Commits:** `eb6ba58` … `f464fa5` + close-out commit
**Specification:** [`docs/ORPA-004_PLAN.md`](ORPA-004_PLAN.md) — the approved plan (Revision 2 +
final clarifications) is authoritative. Scope changes against the original draft checklist (owner
decisions): R2 uploads/media library and AI translation generation are **deferred**; ORPA-004
delivers media _references_ (with a publish gate) and the translation review/freshness state only.

### Milestones (one local commit per verified milestone, no push)

- [x] 0. Baseline verification, documentation, approved plan preserved
- [x] 1. Public routing + D1 batch semantics spike (throwaway, findings in HANDOFF)
- [x] 2. Shared content schemas, validators, and contracts (`src/lib/content/`)
- [x] 3. Additive migration `0003_content_engine.sql` + seed + schema mirror
- [x] 4. Secure content API skeleton and document operations
- [x] 5. Draft saving, concurrency, and checkpoints
- [x] 6. Revision history and restoration
- [x] 7. Publishing, unpublishing, archiving, and route protection
- [x] 8. Translation approval and publication provenance
- [x] 9. Category management and versioned assignments
- [x] 10. Minimal public CMS delivery (C1 hybrid)
- [x] 11. Final verification and documentation close-out

### Acceptance criteria

See `docs/ORPA-004_PLAN.md` §15 (ticked here only when verified):

- [x] Safe document creation and editing; he/en locales independent — `content-documents`,
      `content-drafts`, `content-publishing` (one-language publish), runtime E2E
- [x] Autosave concurrency protection and reliable retries (replay, conflicts, key reuse) —
      `content-drafts` (18 tests incl. concurrent saves and duplicates)
- [x] Explicit publication without a build or deployment; independent he/en publication —
      runtime `content.test.ts` on `astro preview` (visible on the next request, `no-store`)
- [x] Immutable revision history, checkpoints with retention, restoration — `content-revisions`,
      `content-drafts` (retention 30 + referenced, FK coverage), `content-migration`
- [x] Version-bound translation approval; published freshness from immutable provenance —
      `content-translations` (owner's H5/E3/H6 scenario), `content-migration`
- [x] Safe archival and recovery (unarchive never republishes) — `content-archive-routes`,
      runtime E2E
- [x] Route changes only before first publication, with optimistic concurrency —
      `content-archive-routes` (`route_conflict`, `route_locked`, races)
- [x] Category assignments respect publication boundaries — `content-categories`
- [x] Server-side permission enforcement on every endpoint; failed CAS never succeeds or audits
      — `content-http` (matrix, denied states, real 2FA session) + before/after snapshots in
      every conflict test
- [x] End-to-end HTTP tests against the local Workers + D1 runtime — `tests/runtime/content.test.ts`
      (12 tests)
- [x] `npm run verify` passing; local DB inspect/verify clean; docs updated; clean tree — final
      run exit 0 (248 / 267 / 24 / 39); `db:verify:local` clean; tree clean after the close-out
      commit

### Verification results (2026-11-27, Node 24.22.3, Windows 11)

| Command / check                                  | Result                                                                                                                                               |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline `npm run verify` on `072630a` (before)  | Pass — exit 0 (201 / 152 / 22 / 27)                                                                                                                  |
| `npm run verify` after each milestone 2–10       | Pass — exit 0 each time (counts in `docs/HANDOFF.md` → ORPA-004 progress)                                                                            |
| Final `npm run verify` (close-out)               | Pass — exit 0: 248 / 267 / 24 / 39; `astro check` 0/0/0; `npm audit` 0                                                                               |
| `db:reset:local` (Step 3) / `db:verify:local`    | 3 migrations + seed; `quick_check` ok, 13 checks empty                                                                                               |
| Manual `astro dev` smoke test (seeded local D1)  | Published article 200 + `no-store`, draft text absent; unpublished / archived / unknown 404; static `/he/about` unchanged; content API anonymous 401 |
| Secret scan of all files changed since `072630a` | Clean                                                                                                                                                |

**Outstanding issues:** none blocking. Deferred follow-ups (outside ORPA-004): media delivery / R2
(reassess before ORPA-005), home/about cutover to the CMS (ORPA-005), Workers CPU benchmark and the
runtime D1 dependency of CMS pages (ORPA-008), locked published URLs until redirects (ORPA-007), and
identical Administrator/Editor content permissions. All 17 criteria of `docs/ORPA-004_PLAN.md` §15
are ticked there with evidence; see `docs/HANDOFF.md` → Open Issues & Blockers.

## ORPA-005 — Public Website

**Status:** Not Started · **Dependencies:** ORPA-004

- [ ] Design system (Hebrew-capable typography, brand colors, logo)
- [ ] Hybrid scrolling homepage + dedicated content pages
- [ ] Blog: articles, categories, search
- [ ] SEO: metadata, hreflang, sitemap, structured data
- [ ] Accessibility audit (Israeli Standard IS 5568 / WCAG 2.x AA)
- [ ] Remove ORPA-001 placeholder content and `ReactIslandDemo`
- [ ] Home/about cutover to the CMS (two-phase plan in `docs/ORPA-004_PLAN.md` §3)
- [ ] **Media dependency (owner, 2026-11-27):** production-quality public pages with images need
      an operational media delivery solution (R2 uploads + delivery) before ORPA-005 is completed.
      **Reassess before ORPA-005 implementation starts** whether media must be built earlier;
      ORPA-004 blocks publishing any media reference (temporary gate).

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
