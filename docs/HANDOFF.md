# HANDOFF.md — Project State & Continuity

> Main source of truth for the current project state. **Last updated: 2026-11-27**, at the end of
> the ORPA-004 closure (implemented, automatically verified, **owner-accepted**). If anything
> here disagrees with the repository, trust the repository and fix this file.

---

## Project Overview

- **Project:** Professional bilingual law-firm website and custom CMS for **Orpa Dolev**.
- **Brand names:** Hebrew **"ערפה דולב"**, English **"Orpa Dolev"** (confirmed by the owner).
- **Target domain:** `orpadolev.com` (currently on Wix; **do not** touch DNS or Wix).
- **Business requirements (future tasks, not yet built):**
  - Bilingual Hebrew (RTL, default) / English (LTR) public site; hybrid scrolling homepage plus
    dedicated content pages; responsive public site and admin dashboard.
  - Two accounts: Administrator and Editor/Publisher; email/password + two-factor authentication.
  - `/admin` dashboard plus inline editing through a side panel; Tiptap rich-text articles.
  - Draft autosave with manual publishing; independent publishing per page and per language;
    revision history and periodic recovery snapshots; archiving and restoration.
  - AI-assisted English translations that require human approval.
  - Blog articles, categories, search; WhatsApp integration; contact / appointment-request form
    with email notifications **without storing inquiries in the database**.
  - Minimal dependence on third-party services. Accessibility compliance (Israeli Standard
    IS 5568 / WCAG 2.x AA) is expected for a public Israeli business site.
- **Main architectural decisions:** custom full-stack app (no Wix, Sanity, Firebase, or other
  CMS); Astro + React islands; Cloudflare Workers + D1 + R2 backend; custom admin at `/admin`.
- **Development workflow:** local first → staging → production. Tasks ORPA-001 … ORPA-008
  (see `docs/TASKS.md`), each started only on explicit owner instruction. Every agent follows
  `AGENTS.md`. Gate before "done": `npm run verify`.

## Technology Stack

### Installed (exact versions from `package-lock.json`)

| Package                         | Version                          | Role                                                   |
| ------------------------------- | -------------------------------- | ------------------------------------------------------ |
| Node.js (runtime, system)       | 24.22.3                          | `.node-version` = `24`                                 |
| npm                             | 11.6.2                           | package manager                                        |
| astro                           | 7.4.13                           | framework (static pages + on-demand API routes)        |
| @astrojs/cloudflare             | 14.4.9                           | adapter: Workers runtime for dev, preview, and build   |
| @cloudflare/vite-plugin         | 1.70.0                           | via the adapter: runs `astro dev`/`preview` on workerd |
| wrangler                        | 4.163.0 (**exact**)              | D1 CLI, `wrangler types`, `getPlatformProxy` (tests)   |
| miniflare / workerd             | 5.20261116.0-beta / 1.20261116.1 | local Workers runtime + local D1                       |
| vite (via astro)                | 8.3.8                            | bundler/dev server                                     |
| @astrojs/react                  | 7.1.9                            | React islands                                          |
| react / react-dom               | 19.3.1                           | interactive components                                 |
| tailwindcss / @tailwindcss/vite | 4.3.5                            | styling (Vite plugin, CSS-first config)                |
| typescript                      | 6.0.3                            | **pinned `~6.0.3`** — see constraints                  |
| @astrojs/check                  | 0.9.12                           | `astro check` diagnostics                              |
| eslint                          | 10.15.0                          | linting (flat config)                                  |
| @eslint/js                      | 10.0.1                           | base JS rules                                          |
| typescript-eslint               | 8.73.0                           | TS rules                                               |
| eslint-plugin-astro             | 3.2.1                            | `.astro` rules                                         |
| eslint-plugin-react-hooks       | 7.1.1                            | hooks rules for `.tsx`                                 |
| globals                         | 17.14.0                          | global variable sets for ESLint                        |
| prettier                        | 3.10.1                           | formatting                                             |
| prettier-plugin-astro           | 1.1.2                            | `.astro` formatting                                    |
| prettier-plugin-tailwindcss     | 0.8.1                            | class sorting (must be the last plugin)                |
| vitest                          | 5.1.1                            | tests                                                  |
| @types/react / @types/react-dom | 19.3.0                           | React types                                            |
| @types/node                     | 24.19.2                          | Node types for configs, scripts, and tests             |
| better-auth                     | 1.7.26 (**exact**)               | authentication (ORPA-003): sessions, scrypt, TOTP 2FA  |
| kysely (via better-auth)        | 0.29.9                           | Better Auth's own query builder + bundled D1 dialect   |
| uqr                             | 0.1.3                            | local QR code matrix for TOTP enrollment (zero deps)   |
| happy-dom (dev)                 | 21.0.4                           | DOM for interactive island tests (Vitest environment)  |

All dependencies were installed with a 7-day release cooldown (`npm install --before=…`; ORPA-002
and ORPA-003 used `--before=2026-11-19`). `npm audit`: 0 vulnerabilities (2026-11-26). `npm ls`
labels the
optional WASM fallbacks `@img/sharp-wasm32` and `@napi-rs/wasm-runtime` as "extraneous"; both are
`optional: true` in the lockfile and harmless.

**Why wrangler is pinned exactly to 4.163.0:** `@cloudflare/vite-plugin` 1.70.0 (used by the
adapter for `astro dev`/`preview`) depends on exactly `wrangler@4.163.0`. Pinning the top-level
`wrangler` to the same version dedupes the tree to **one** wrangler/miniflare/workerd, so the D1
CLI (migrations) and the dev/preview runtime use the same local database engine and file
(verified: same SQLite file in `.wrangler/state/v3/d1/`). When upgrading the adapter, move
`wrangler` to whatever its vite plugin pins. No `@cloudflare/workers-types`: `wrangler types`
generates the runtime types.

**ORPA-003 dependency justifications:**

- **`better-auth` 1.7.26, pinned exactly** — owner-selected authentication library (no custom
  authentication or cryptography). Supports D1 natively, email/password with scrypt, TOTP with
  recovery codes. The database schema (migration 0002) depends on its version: upgrade only
  together with the drift test (`tests/db/auth-schema.test.ts`) and, if needed, a new migration.
- **`uqr`** — the enrollment QR code must be rendered locally (the provisioning URI contains the
  TOTP secret, so no external QR service). Zero dependencies, ~80 KB unpacked; only its `encode()`
  matrix is used and drawn as SVG by `QrCode.tsx`. The platform has no QR encoder.
- **`happy-dom` (dev only)** — interactive tests of the admin islands (loading states, duplicate
  submissions, failures, enrollment steps) need a DOM; it is Vitest's own supported environment.
  Tests use `react-dom/client` + `act` directly, so no testing-library packages were added.

### Important configuration decisions

- `site: 'https://orpadolev.com'` (absolute canonical/hreflang URLs only).
- `trailingSlash: 'never'` + `build.format: 'file'` → `dist/client/he.html`,
  `dist/client/en/about.html`; URLs `/he`, `/en/about`.
- **Cloudflare adapter** (`astro.config.ts`): default static output — every public page is
  **prerendered**; only on-demand routes run in the Worker: `/api/health`, `/api/auth/*`,
  `/api/admin/access-check`, and the injected `/admin*` pages (ORPA-003). `imageService:
'passthrough'` (no Images binding; image strategy is ORPA-005) and `session: false` (no SESSION
  KV binding; Better Auth keeps sessions in D1). Both avoid bindings that a future deploy would
  auto-provision. The adapter is **skipped when `process.env.VITEST` is set** (see decision 11).
  `persistState: { path }` is set only when `ORPA_D1_PERSIST_DIR` is set (runtime test harness).
- **Middleware** (`src/middleware.ts`): skips prerendered pages; every on-demand route goes
  through the auth guard (decision 18).
- **Root redirect:** Astro `redirects: { '/': { status: 302, destination: '/he' } }` → emitted by
  the adapter into `dist/client/_redirects` (`/ /he 302`).
- **Trailing-slash redirects:** integration `src/integrations/trailing-slash-redirects.ts`
  appends locale-scoped 301 rules to `dist/client/_redirects` at build time (decision 10).
- **`wrangler.jsonc`:** `name: orpa-dolev-website`, `compatibility_date: 2026-11-16` (the
  installed workerd's date), D1 binding `DB` (`database_name: orpa-dolev`, `migrations_dir:
migrations`), **no `database_id`** (not needed locally; verified). The adapter adds `main` and
  the `ASSETS` binding itself. Node.js compatibility (needed by Better Auth) is **on by default**
  for this compatibility date. `compatibility_flags: ["nodejs_compat_do_not_populate_process_env"]`
  keeps secrets out of `process.env` (decision 21). `secrets.required: ["BETTER_AUTH_SECRET",
"BETTER_AUTH_URL"]` declares the auth settings (no values in the file).
- **Types:** `worker-configuration.d.ts` (committed, ~630 KB, generated by `npm run cf-typegen`)
  declares `Env { DB: D1Database; BETTER_AUTH_SECRET: string; BETTER_AUTH_URL: string }`, the
  workerd runtime types, and `cloudflare:workers`. Secret names come from `secrets.required`, so
  the generated file is identical with or without a local `.dev.vars`.
  `npm run cf-typegen:check` (part of `verify`) fails if it is stale. No DOM type conflicts
  (`astro check` clean).
- i18n: `locales ['he','en']`, `defaultLocale 'he'`, `prefixDefaultLocale: true`,
  `redirectToDefaultLocale: false` (root handled by the `redirects` entry).
- TypeScript: `astro/tsconfigs/strict` + `noUncheckedIndexedAccess`, `jsx: react-jsx`, alias
  `@/*` → `src/*`. No `baseUrl` (deprecated in TS 6).
- Line endings forced to LF (`.gitattributes`, `.editorconfig`) so Prettier passes on Windows.

### Planned services (not implemented)

R2 + media delivery (media milestone; reassess before ORPA-005), Tiptap editor (ORPA-006), email
delivery provider (ORPA-007), AI translation provider (future; ORPA-004 provides the hook). (Better
Auth is implemented — ORPA-003; the content engine — ORPA-004.)

## Current Development State

- **Current milestone:** **ORPA-003 — Authentication & Authorization: COMPLETED.**
  Implementation, automated verification, and owner manual acceptance passed (closed 2026-11-27).
  Implementation commit **`0c52ca0`** (`feat: ORPA-003 authentication and authorization`); the
  documentation-closure commit follows it (`git log --oneline`). Local development only: nothing
  pushed, nothing deployed, no remote Cloudflare resources.
- **ORPA-004 — Content Management Engine: CLOSED (owner-accepted 2026-11-27).** Plan (Revision 2 + four final clarifications) approved and
  implementation authorized by the owner on 2026-11-27; the approved plan is preserved in
  **`docs/ORPA-004_PLAN.md`** (functional specification). Milestones 0–11 done with one local
  commit each (see "ORPA-004 progress" below and `git log --oneline`). Final `npm run verify`:
  Verification & Quality → ORPA-004 results. Owner manual acceptance (passed): "ORPA-004 owner acceptance
  checklist" (not performed by an agent). Nothing pushed, nothing deployed, no remote Cloudflare
  resources. **Do not start ORPA-005** before owner acceptance.
- **Implemented in ORPA-004:** additive migration `0003_content_engine.sql`; shared content model
  and validation (`src/lib/content/`, `astro/zod`); secure content API `/api/admin/content/*`
  (allowlisted routes with permissions, per-user write limit); documents and locales; autosave
  with optimistic concurrency and idempotent retries; automatic / manual checkpoints with
  retention; revision history and restore; publish / safe unpublish / archive / unarchive; route
  changes only before first publication; version-bound translation approval with immutable
  publication provenance and a provider hook; category definitions and versioned assignments;
  on-demand public delivery of published content (C1 hybrid, `no-store`) with a minimal safe
  renderer; unit, component, D1, build-output, and runtime tests.
- **Not production-ready:** the release gates under Open Issues & Blockers → "Open production /
  release risks" are deliberately still open.
- **ORPA-003 verification summary:** `npm run verify` passed (exit 0): unit + component 201/201,
  D1 152/152, build-output 22/22, runtime 27/27; `astro check` 0/0/0; `npm audit` 0
  vulnerabilities. Owner browser acceptance: see Authentication → Owner manual acceptance.
- **Implemented in ORPA-003:** Better Auth (email + password, mandatory TOTP, one-time recovery
  codes) on Workers + D1; migration `0002_auth_foundation.sql`; per-session assurance; allowlisting
  auth wrapper with origin checks, exact-key JSON bodies, minimal responses, and an atomic HMAC-keyed
  D1 rate limiter; deny-by-default middleware guard; roles `admin`/`editor` with a permission map;
  admin-only access-check endpoint; local-only account CLI; minimal Hebrew admin UI (sign-in, TOTP
  challenge / recovery code, enrollment with local QR and recovery codes, landing, sign-out);
  `docs/FRONTEND_GUIDELINES.md`; unit, component, D1, runtime, and build-output tests.
- **ORPA-002:** Completed on 2026-11-26 (see Verification & Quality and `docs/TASKS.md`).
- **ORPA-001:** Completed and **accepted by the owner** on 2026-11-26 (owner's manual browser
  test: the React demo button and language switching work).
- **Owner adjustments applied in ORPA-002:** (1) trailing-slash 301s for public page URLs only —
  no blanket rules for `/api/*`; dev/preview/production differences documented below; (2) a
  translation is outdated when the source's **published revision** changes, not its draft;
  (3) route paths respect locale boundaries.
- **Implemented in ORPA-002:** Cloudflare adapter + wrangler; `wrangler.jsonc` with local D1
  binding `DB`; migration `0001_initial_schema.sql` (8 tables, constraints, indexes, 5 triggers,
  1 view — see `docs/DATABASE.md`); local DB scripts (all `--local`); development-only seed;
  server-only data-access layer (`src/server/db/`); `GET /api/health`; root 302 redirect;
  locale-scoped trailing-slash 301 rules; ESLint guard keeping server code out of React
  components; unit, D1 integration, build-output, and runtime (preview) test suites.
- **Functional:** `npm run dev` and `npm run preview` on workerd with local D1 (admin sign-in
  needs a filled `.dev.vars` and an account from `npm run auth:accounts:local`); build; all
  quality commands; local DB scripts.
- **Not implemented (by design):** admin dashboard and editor UI (ORPA-006), media uploads /
  R2 / media delivery (media milestone — reassess before ORPA-005), AI translation provider,
  published-URL renaming with redirects (ORPA-007), public website design / listings / search
  (ORPA-005), user management UI, password reset by email, remote Cloudflare resources,
  deployment.

## Architecture & Codebase

### Folder structure

```text
ORPA/
├── AGENTS.md                    # rules for all coding agents (read first)
├── CLAUDE.md                    # imports AGENTS.md for Claude Code
├── README.md                    # human setup guide (Windows)
├── docs/
│   ├── HANDOFF.md               # this file — project state
│   ├── TASKS.md                 # roadmap + checklists
│   ├── DATABASE.md              # D1 schema, conventions, lifecycle, local DB commands
│   ├── FRONTEND_GUIDELINES.md   # frontend engineering standards (read before frontend work)
│   └── ORPA-004_PLAN.md         # approved ORPA-004 plan (content engine specification)
├── astro.config.ts              # site, i18n, URLs, Cloudflare adapter, redirects, integrations
├── wrangler.jsonc               # Worker config: compat date/flags, D1 binding DB, auth secrets
├── worker-configuration.d.ts    # generated by `npm run cf-typegen` (do not edit)
├── migrations/
│   ├── 0001_initial_schema.sql  # schema v1 (append-only migrations)
│   ├── 0002_auth_foundation.sql # users + Better Auth tables (ORPA-003)
│   └── 0003_content_engine.sql  # autosave, approvals, provenance, checkpoints (ORPA-004)
├── db/
│   ├── seed/development.sql     # development-only fake dataset (no accounts)
│   └── queries/                 # inspect.sql, verify.sql (used by npm db:* scripts)
├── scripts/db-reset-local.mjs   # recreate the local D1 database (migrations + seed)
├── scripts/auth-accounts-local.mjs  # local-only account CLI (create, set-password, reset-two-factor)
├── tsconfig.json / eslint.config.js / .prettierrc.json / .prettierignore
├── vitest.config.ts             # unit + component tests (Astro Vite config, adapter skipped)
├── vitest.db.config.ts          # D1 integration tests (wrangler + Miniflare, temp databases)
├── vitest.build.config.ts       # build-output tests (reads dist/)
├── vitest.runtime.config.ts     # runtime tests against `astro preview` (workerd)
├── .env.example / .dev.vars.example   # variable names only (BETTER_AUTH_SECRET, BETTER_AUTH_URL)
├── .gitignore / .gitattributes / .editorconfig / .node-version
├── public/favicon.svg
├── src/
│   ├── middleware.ts            # auth guard for every on-demand route (deny by default)
│   ├── env.d.ts                 # App.Locals.auth typing
│   ├── i18n/                    # config.ts (locales — single source), ui.ts, utils.ts
│   ├── integrations/
│   │   ├── trailing-slash-redirects.ts   # build-time _redirects rules
│   │   └── admin-routes.ts      # injects the on-demand /admin* pages (outside locale routing)
│   ├── admin/pages/             # /admin, /admin/login, /admin/2fa, /admin/2fa/setup (injected)
│   ├── layouts/                 # BaseLayout.astro (public), AdminLayout.astro (admin)
│   ├── lib/admin-auth.ts        # browser ↔ server auth contract (paths, error codes, guards)
│   ├── lib/content/             # content model + validation (astro/zod), rich text, routes,
│   │                            # canonical JSON, schema upgrades, content API contract
│   ├── components/ui/           # SiteHeader, LanguageSwitcher, SiteFooter
│   ├── components/content/      # safe renderers for published content (ContentPage, RichText…)
│   ├── components/react/        # ReactIslandDemo.tsx (placeholder; remove in ORPA-005)
│   │   └── admin/               # LoginForm, TwoFactorChallenge, TwoFactorEnrollment, QrCode,
│   │                            # SignOutButton, auth-api.ts, use-auth-request.ts, shared.tsx
│   ├── pages/
│   │   ├── [locale]/index.astro, [locale]/about.astro   # prerendered
│   │   ├── [locale]/[...slug].astro                      # on demand: published CMS pages
│   │   └── api/health.ts, api/auth/[...all].ts, api/admin/access-check.ts,
│   │       api/admin/content/[...path].ts               # on demand
│   ├── server/                  # server-only (see src/server/README.md)
│   │   ├── db/client.ts, query.ts, json.ts, schema.ts, documents.ts
│   │   ├── auth/                # config, roles, schema, auth, session, access, guard, handler,
│   │   │                        # limiter, access-check, provisioning
│   │   ├── content/             # handler, http, result, audit, locales, documents, drafts,
│   │   │                        # revisions, publishing, translations, categories, public
│   │   └── health.ts
│   └── styles/global.css
└── tests/
    ├── support/totp.ts          # test-only RFC 6238 authenticator
    ├── unit/                    # i18n, db helpers, health, redirects, auth roles/config/access/handler
    ├── components/              # BaseLayout, AdminLayout (Container API), ReactIslandDemo,
    │                            # admin/* islands (happy-dom)
    ├── db/                      # ORPA-002 suites + auth-* (ORPA-003) + content-* (ORPA-004)
    │                            # against real temporary D1 databases
    ├── build/output.test.ts     # dist/client HTML, _redirects, Worker config, no secrets in client
    └── runtime/                 # global-setup (temp D1 + accounts + astro preview), preview,
                                 # auth, content (publish → visible end to end)
```

Build output: `dist/client/` (static pages, `_astro/`, `_redirects`, `_headers`,
`.assetsignore`) and `dist/server/` (`entry.mjs` Worker + generated `wrangler.json`).

### Data flow

- **Pages (build time):** `getStaticPaths` emits one page per locale → page passes `locale` and a
  locale-independent `path` to `BaseLayout` → translated strings, nav/switcher links,
  canonical/hreflang. Served as static assets by Cloudflare; the Worker is not invoked.
- **API (request time):** request → Cloudflare asset layer (no matching asset) → Worker
  (`@astrojs/cloudflare` handler) → `src/pages/api/health.ts` imports `env` from
  `cloudflare:workers` → `handleHealthCheck(env)` (`src/server/health.ts`) → `getDatabase(env)`
  validates the `DB` binding → parameterized `SELECT 1` → JSON response (`no-store`).
- **Redirects:** `/` and trailing-slash page URLs are answered by the asset layer from
  `_redirects` (no Worker invocation). Anything that reaches the Worker with a trailing slash is
  normalized by Astro core (301 GET / 308 other methods).
- **Auth API:** `POST /api/auth/<endpoint>` → `[...all].ts` → `handleAuthRequest(request, env)`
  (allowlist → origin → JSON body → rate limit → session state → rebuilt request to Better Auth →
  minimal response). See "Authentication (ORPA-003)".
- **Admin pages / admin API:** request → Worker → `src/middleware.ts` → `guardRequest` resolves the
  session from D1 (`locals.auth`) and allows, redirects (302), or denies (401/403) → page or route,
  which checks permissions with `authorize()`.
- **Content API (ORPA-004):** `/api/admin/content/*` → guard (2FA session, same-origin writes) →
  `[...path].ts` → `handleContentRequest` → allowlisted route + `authorize(permission)` → write
  limit → exact-key JSON body → `src/server/content/*` → one CAS-guarded `db.batch()` (+ audit) →
  JSON (`no-store`).
- **Published CMS pages (ORPA-004, C1):** `GET /he/...` → asset layer (prerendered pages win) →
  Worker → middleware (public pattern `/[locale]/[...slug]`) → `[...slug].astro` validates the path
  → `getPublishedByRoute` (published revision of a non-archived document) → `BaseLayout` +
  `ContentPage` → HTML with `Cache-Control: no-store` (404 / 503 otherwise).

### Decisions and rationale

1. **Pages pass `path` explicitly instead of parsing `Astro.url`.** With `build.format: 'file'`
   Astro sets `Astro.url.pathname` to `…/about.html` during builds; an explicit path avoids that
   and will map cleanly to CMS slugs later.
2. **Dynamic `[locale]` routes** (not duplicated `he/` and `en/` folders): one template per page.
3. **Own pure i18n helpers** (testable without Astro virtual modules); Astro's i18n config is
   still set so `Astro.currentLocale` and future i18n features work.
4. **Root `/` → HTTP 302 to `/he`** (owner decision 2026-11-26: always Hebrew, no
   Accept-Language detection; 302 so the behaviour can change later without browsers caching
   it permanently). Replaces ORPA-001's meta-refresh page (`src/pages/index.astro` deleted).
5. **Cloudflare adapter added in ORPA-002** (deferred from ORPA-001 by owner decision).
6. **TypeScript 6.0.x, ESLint 10, Node 24** — forced by tool compatibility (see constraints).
7. **Accessibility baseline from day one** (owner requirement): landmarks, skip link, focus
   ring, `aria-current`, labeled navs, `lang`/`hreflang` on language links, logical CSS for RTL.
8. **No web fonts yet** — system font stack (Segoe UI covers Hebrew on Windows). Typography is
   an ORPA-005 design decision.
9. **Canonical URLs have no trailing slash** (owner decision 2026-11-26). Equivalent public page
   URLs with a trailing slash redirect permanently (301) where the runtime supports it. No
   blanket 301 rules for `/api/*` or state-changing endpoints.
10. **Trailing-slash 301s via build-generated, locale-scoped `_redirects` rules** —
    `/he/ /he 301`, `/he/:p1/ /he/:p1 301`, … up to 3 segments after the locale, for every locale
    in `src/i18n/config.ts` (8 rules; generated, so the locale list is not duplicated). Without
    them Cloudflare's `html_handling` answers `/he/` with a **307**. No generic `/:a/` rule, so
    `/api/*` is never matched (owner requirement).
11. **Adapter skipped under Vitest.** With the adapter loaded, `@cloudflare/vite-plugin` tries to
    run Vitest's runner inside workerd (`ReferenceError: module is not defined`). Unit/component
    tests do not need Worker bindings; the Worker runtime is covered by `test:db` (Miniflare via
    `getPlatformProxy`) and `test:runtime` (`astro preview`).
12. **No ORM.** D1 prepared statements behind three typed helpers (`queryAll`, `queryFirst`,
    `run`) cover ORPA-002; an ORM would add a dependency without clear benefit now. Revisit if
    ORPA-004 query volume justifies it (Better Auth brings its own D1 adapter).
13. **Schema conventions** (STRICT, TEXT UUID keys, UTC ISO timestamps, `ON DELETE RESTRICT`
    everywhere, JSON objects only, triggers for immutability/append-only, translation freshness
    against the source's **published revision**) — full rationale in `docs/DATABASE.md`.
14. **Thin API route + testable server functions.** Only `src/pages/api/*.ts` imports
    `cloudflare:workers`; functions in `src/server/` take `env: unknown` / `D1Database`, so they
    run in plain Node tests. ESLint blocks `@/server/*` and `cloudflare:workers` in
    `src/components/react/**`.
15. **`worker-configuration.d.ts` is committed** (types available right after clone; staleness
    caught by `cf-typegen:check` in `verify`).
16. **Better Auth 1.7.26 with native D1** (ORPA-003). No ORM was added: Better Auth detects the D1
    binding and uses its own bundled Kysely D1 dialect. Pinned exactly; upgrades go through the
    schema drift test.
17. **Auth tables in snake_case** (`users`, `auth_*`), mapped through Better Auth's
    `modelName`/`fields` options in one module (`src/server/auth/schema.ts`), STRICT, ISO-text
    timestamps, `ON DELETE RESTRICT` (project convention; users are never hard-deleted). The 0001
    actor columns stay **soft references** to `users.id` (no foreign keys), so audit history
    survives account changes.
18. **Deny-by-default middleware guard** classifies on-demand routes by Astro's route pattern:
    public (`/api/health`, `/api/auth/[...all]`, error pages), sign-in pages, the enrollment page,
    and **everything else protected** (full session required). Admin API routes additionally
    check a permission with `authorize()`; the role is always read from D1.
19. **Per-session assurance.** Better Auth does not record whether a session passed the second
    factor, so `auth_sessions.assurance` is set by a database hook: `two_factor` only for sessions
    created by `verify-totp` / `verify-backup-code`, otherwise `password` (15-minute lifetime,
    enrollment only). Admin access requires `two_factor` + completed enrollment + a valid role.
20. **Allowlisting auth wrapper** (`src/server/auth/handler.ts`) instead of exposing Better Auth's
    handler: 5 endpoints, each only in the right session state; exact-key JSON bodies (no
    `trustDevice`, `rememberMe`, `callbackURL`); strict `Origin`; rebuilt request; responses
    without tokens or user records; atomic HMAC-keyed D1 rate limits (Better Auth's limiter is off).
21. **Secrets only via the `env` binding** (`nodejs_compat_do_not_populate_process_env`), declared
    in `secrets.required` (deterministic types; no values in the repository).
22. **Admin pages are injected routes** (`src/integrations/admin-routes.ts`): with
    `prefixDefaultLocale: true`, Astro would answer 404 for an unprefixed on-demand page in
    `src/pages/admin/`. Admin UI language is passed explicitly (`locale: 'he'`).
23. **Local-only account provisioning** (`npm run auth:accounts:local`); no HTTP endpoint creates
    accounts. `src/server/auth/provisioning.ts` stays Node-loadable (type stripping): runtime
    imports only `better-auth/crypto` and `./roles.ts` (ESLint-enforced).
24. **C1 hybrid public delivery (owner-approved 2026-11-27):** static assets and prerendered pages
    stay static; CMS-backed pages render on demand from the published revision in D1 via
    `src/pages/[locale]/[...slug].astro`, `Cache-Control: no-store`, no edge HTML cache or purge
    (a separate future decision). Prerendered paths are reserved for CMS routes; ORPA-005 cutover
    plan in `docs/ORPA-004_PLAN.md` §3.
25. **One content API route with an allowlist** (`/api/admin/content/[...path]` →
    `contentRoutes`): every entry names its permission; the matrix is tested; deny by default.
26. **Content writes = one batch, one precondition** (owner clarification 3): the primary
    statement's `meta.changes` decides; dependent statements share the precondition or reference a
    fresh id; a failed CAS is a conflict or a truthful no-op, never success, never an audit event.
27. **Autosave idempotency with the last request id + canonical-content comparison** (no
    idempotency table): sufficient with one in-flight write per locale (client contract).
28. **Version-bound translation approval + immutable publication provenance** (owner corrections
    1–2): `translation_approved_*` on the draft; `content_revisions.translation_source_revision_id`
    on published revisions; public freshness from `published_translation_freshness`; the 0001 view
    is kept (draft level, alias `draft_translation_freshness`). `ai_draft` = "review required".
29. **Archive clears publication pointers; unarchive never republishes** (owner-approved);
    bringing content back = restore the previously live revision + explicit publish.
30. **Route changes only before first publication** (`route_locked` permanently afterwards, until
    redirect support exists); route updates use `expectedRoutePath` (owner clarification 2).
31. **Category assignments are versioned content** (`categoryIds` per article locale); definitions
    are global metadata (`content.publish`); `document_categories` deprecated (not dropped).
32. **Media publish gate (temporary):** no media reference can be published until media delivery
    exists; the renderer never outputs unresolved media (owner clarification 4 / correction 9).
33. **Content validation with `astro/zod`** (no new package); content stored as canonical JSON;
    schema-version upgrade chain kept forever.

### URL behaviour by environment (verified 2026-11-26 unless noted; CMS rows 2026-11-27)

| Request                                   | `astro dev`                                 | `astro preview` (workerd, same asset layer as production) | Production (Cloudflare)          |
| ----------------------------------------- | ------------------------------------------- | --------------------------------------------------------- | -------------------------------- |
| `/`                                       | **301** → `/he` ¹                           | **302** → `/he` (`_redirects`)                            | 302 expected (same `_redirects`) |
| `/he/`, `/en/about/`                      | **404** ²                                   | **301** → slashless (query string kept)                   | 301 expected                     |
| `/he/a/b/c/d/` (deep)                     | 404                                         | 301 via Astro core in the Worker (no such page)           | expected same                    |
| `/he.html`                                | 404                                         | 307 → `/he` (Cloudflare `html_handling`)                  | expected same                    |
| `/api/health/` GET                        | 404                                         | 301 → `/api/health` (**Astro core**, not our rules)       | expected same                    |
| `/api/health/` POST                       | —                                           | **308** → `/api/health` (Astro core; keeps method/body)   | expected same                    |
| `/api/health` POST                        | —                                           | 404 (no POST handler; read-only endpoint)                 | expected same                    |
| `/admin` (anonymous)                      | 302 → `/admin/login`                        | 302 → `/admin/login` (middleware)                         | expected same                    |
| `/admin/`                                 | —                                           | 301 → `/admin` (Astro core)                               | expected same                    |
| Published CMS page (`/he/articles/x`)     | 200, `no-store` (verified 2026-11-27, seed) | 200, `no-store` (`tests/runtime/content.test.ts`)         | expected same (Worker + D1)      |
| Unpublished / archived / unknown CMS path | 404, `no-store`, noindex                    | 404, `no-store`, noindex                                  | expected same                    |
| `/fr/x`, `/api/unknown`, `/admin/unknown` | 404                                         | 404 (Astro i18n post-processor; page rejects before DB)   | expected same                    |
| `/he/articles/x/` (CMS, slash)            | 404 ²                                       | 301 → slashless (`_redirects`)                            | 301 expected                     |
| `/api/admin/content/*` (anonymous)        | 401 `session_expired`                       | 401 `session_expired` (guard)                             | expected same                    |

¹ Astro dev answers config redirects with 301 unless the destination is itself a route key; `/he`
is produced by the dynamic `[locale]` route, so dev ignores `status: 302`
(`computeRedirectStatus` in `astro/dist/core/redirects/render.js`). Preview/production use
`_redirects`, which carries 302. ² `astro dev` does not apply `_redirects` (we do not enable the
adapter's experimental dev flag). Production is **unverified** — nothing is deployed.

### Known technical constraints

- **TypeScript 7 incompatible** with `@astrojs/check` (peer `^5 || ^6`) and `typescript-eslint`
  (peer `<6.1.0`). Keep `typescript@~6.0.3`.
- **Astro 7 requires Node ≥ 22.23.4**; `eslint-plugin-astro` 3.x requires ^22.22.3 / ^24.16 /
  ≥ 26.3 (`package.json` `engines` mirrors this).
- **`eslint-plugin-jsx-a11y` 6.10.2 does not support ESLint 10** → no a11y lint rules yet.
- **`src/fetch.ts` is reserved** by Astro 7 (advanced routing). Rust compiler is strict about
  HTML validity. `compressHTML` defaults to `'jsx'`.
- **Container API is experimental** (`experimental_AstroContainer`) — may break on minor
  upgrades; the build-output suite covers the same guarantees.
- Dynamic `[locale]` route matches any single segment, so unknown paths like `/foo` log a router
  warning in dev and return 404 (expected).
- **`Astro.locals.runtime` no longer exists** (adapter ≥ 13): use
  `import { env } from 'cloudflare:workers'`, `Astro.locals.cfContext` for `waitUntil`.
- **D1:** compound `SELECT`s are limited to a few terms; foreign keys are always enforced;
  `PRAGMA` effects last one transaction. SQLite cannot alter `CHECK`/foreign keys in place.
- **Windows process trees:** stopping a backgrounded `astro dev`/`preview` (or `npx`) can leave
  `node` + `workerd` running. Kill the tree: `taskkill /PID <node pid> /T /F`. The runtime test
  harness does this itself.

## Authentication (ORPA-003)

Better Auth 1.7.26 (email + password, two-factor plugin) on Workers + D1, wrapped by our own
allowlisting handler and a deny-by-default guard. All code is server-side in `src/server/auth/`
except the islands and the shared contract (`src/lib/admin-auth.ts`).

### Sign-in flow

1. **`/admin/login`** → `POST /api/auth/sign-in/email {email, password}`.
   - Wrong credentials (unknown email or wrong password): identical `401 invalid_credentials`.
   - Account **not enrolled yet** → a **password-level** session (15 minutes, `assurance =
'password'`) and `{next: "/admin/2fa/setup"}`. It allows only the enrollment page and the
     `enable` / `verify-totp` endpoints; every admin page or API is denied.
   - Account **enrolled** → **no session**; Better Auth sets a signed `two_factor` challenge
     cookie (10 minutes) and we answer `{next: "/admin/2fa"}`.
2. **`/admin/2fa`** → `verify-totp {code}` or `verify-backup-code {code}` → a new session with
   `assurance = 'two_factor'`, **8 hours, fixed** (no refresh) → `/admin`.
3. **Enrollment (`/admin/2fa/setup`)**: password → `two-factor/enable` (new secret + 10 recovery
   codes, both stored encrypted, not active yet) → the island shows the QR code (rendered locally)
   and manual key **and** the recovery codes; continuing requires ticking "I saved the recovery
   codes" → code from the app → `verify-totp` activates TOTP, replaces the password-level session
   with a `two_factor` one, deletes the user's other password-level sessions, and writes the
   audit event `auth.two_factor_enroll` (one `db.batch`).
4. **Sign-out** (`POST sign-out`) deletes the session row and expires the cookies.

**Interrupted enrollment:** nothing is stored in the browser. Reloading `/admin/2fa/setup` (while
the 15-minute password session lasts) or signing in again starts at step 1; `enable` replaces the
unverified secret and recovery codes, so abandoned ones never work (tested). Admin access stays
denied throughout. If everything else fails: `reset-two-factor` (CLI).

### Roles and permissions (`src/server/auth/roles.ts`)

| Permission            | editor | admin | Meaning                                |
| --------------------- | ------ | ----- | -------------------------------------- |
| `admin.access`        | ✓      | ✓     | enter the admin area                   |
| `content.edit`        | ✓      | ✓     | pages and articles: drafts (future)    |
| `content.publish`     | ✓      | ✓     | publish (future)                       |
| `content.archive`     | ✓      | ✓     | archive / restore (future)             |
| `media.manage`        | ✓      | ✓     | media library (future)                 |
| `translations.review` | ✓      | ✓     | review / approve translations (future) |
| `users.manage`        |        | ✓     | user access (future)                   |
| `settings.manage`     |        | ✓     | administrative configuration (future)  |

Everything except `admin.access` describes future endpoints (ORPA-004/006) and is provisional.
**How future API routes use it:** the middleware already guarantees a fully authenticated session
for every non-public on-demand route; the route then calls
`authorize(Astro.locals.auth, 'content.publish')` (or follows `src/server/auth/access-check.ts`)
and returns 401/403 when it fails. State-changing `/api/*` requests must be same-origin (checked
by the guard). The only protected API today is `GET /api/admin/access-check` (`settings.manage`,
returns `{"status":"ok"}`, no user data).

### Security controls

- **Passwords:** Better Auth scrypt (N=16384, r=16, p=1, 64-byte key, 16-byte salt) via
  `node:crypto` in the Worker; 12–128 characters (enforced by Better Auth and by the CLI).
- **Sessions:** D1-backed, no cookie cache (revocation is immediate), 8-hour fixed lifetime after
  the second factor, 15 minutes for password-level sessions, deleted on sign-out.
- **Cookies:** `HttpOnly`, `SameSite=Strict`, `Path=/`, host-only; `Secure` and the `__Secure-`
  prefix whenever `BETTER_AUTH_URL` is https (tested). Never readable by scripts; tokens never
  appear in response bodies.
- **CSRF / origin:** our wrapper requires `Origin` = `BETTER_AUTH_URL` (and `Sec-Fetch-Site:
same-origin` when sent) and `Content-Type: application/json`; Better Auth's own origin check is
  enabled as a second layer; the guard applies the same origin rule to state-changing admin APIs.
- **Rate limits** (D1, atomic UPSERT, per 15 minutes): sign-in 20 per IP and 10 per email
  (unknown emails too); second factor 20 per IP; enrollment 10 per IP. Keys are HMAC-SHA-256 with
  a key derived from `BETTER_AUTH_SECRET`. Plus Better Auth's two-factor limits: 5 attempts per
  sign-in challenge, account lock for 1 hour after 5 consecutive failed codes.
- **Client IP:** only `CF-Connecting-IP` (set by Cloudflare at the edge); `X-Forwarded-For` is
  ignored.
- **Anti-enumeration:** identical responses for unknown email / wrong password (Better Auth hashes
  a dummy password for unknown emails); the per-email rate limit also applies to unknown emails.
- **No public account creation:** sign-up is disabled in Better Auth _and_ not on the allowlist;
  `role` is server-owned (`input: false`); there is no user-management endpoint.
- **No 2FA bypass:** `trustDevice` is rejected and trust-device cookies are never forwarded;
  `two-factor/disable` and `generate-backup-codes` are not exposed; re-enrollment after
  completion is refused.
- **Secrets:** `BETTER_AUTH_SECRET` signs cookies and encrypts TOTP secrets and recovery codes;
  read only from the `env` binding; never logged (Better Auth's logger is reduced to level +
  message; a test checks the whole flow's console output for passwords, emails, codes, secrets,
  and tokens). Admin and auth responses: `Cache-Control: no-store`, `X-Robots-Tag: noindex`,
  `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: same-origin`.
- **Fail closed:** missing/short secret or invalid URL → 503 for auth and admin routes.

### Local setup and account provisioning (local only)

1. Create `.dev.vars` (git-ignored) from `.dev.vars.example`:
   `BETTER_AUTH_SECRET` = 32+ random characters, e.g.
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`, and
   `BETTER_AUTH_URL=http://localhost:4321` (must match the URL you open).
   (Created on this machine during ORPA-003 with a random secret; never committed.)
2. `npm run db:migrate:local` (or `npm run db:reset:local`).
3. Stop `npm run dev` / `preview`, then create the two accounts (password prompt is hidden):
   - `npm run auth:accounts:local -- create --email <admin email> --name "<name>" --role admin`
   - `npm run auth:accounts:local -- create --email <editor email> --name "Orpa Dolev" --role editor`
     In Git Bash/mintty (no TTY): add `--password-stdin` and pipe the password.
4. `npm run dev` → <http://localhost:4321/admin/login> → enroll an authenticator app → `/admin`.
5. For `npm run preview`: run `npm run build` after creating/changing `.dev.vars` (the build copies
   it to `dist/server/.dev.vars`, which preview reads).

**Recovery:** lost authenticator → sign in with a recovery code. No codes left (or the secret
rotated) → `npm run auth:accounts:local -- reset-two-factor --email <email>` (deletes the TOTP
enrollment and all sessions; the next sign-in re-enrolls). Forgotten password →
`npm run auth:accounts:local -- set-password --email <email>` (signs out everywhere). All three
commands write `audit_events`.

### Staging / production provisioning (documented, NOT implemented)

- Secrets: `wrangler secret put BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`
  (`https://orpadolev.com`, or the staging origin) — only with owner approval (ORPA-008). A
  separate secret per environment. Rotating `BETTER_AUTH_SECRET` signs everyone out **and makes
  every TOTP secret and recovery code unreadable** → every account must be reset and re-enrolled.
- First administrator: generate the account rows locally (hash the password locally with the same
  provisioning code, never send a plain password anywhere), review the SQL, run it once with
  `wrangler d1 execute DB --remote --file=…` with owner approval, then delete the file. The
  administrator enrolls TOTP at the first sign-in.
- Editor (Orpa): created by the administrator — preferably a future invite flow in ORPA-006
  (one-time, expiring link; mandatory TOTP enrollment at first sign-in; audit event) instead of
  sharing a password.
- No provisioning endpoint is to be exposed in any environment.

### Security limitations and known risks

- **Workers CPU (open decision):** ≈ 62 ms CPU per password hash locally vs the Workers Free 10 ms
  limit → staging benchmark + Workers plan decision before production (Open Issues).
- **TOTP codes are reusable within their window** (Better Auth 1.7.26 has no replay protection;
  a code stays valid for up to ~90 s). Mitigated by the password requirement, rate limits, and
  account lockout.
- **Recovery codes are stored encrypted, not hashed** (Better Auth's default `encrypted` mode),
  so anyone with both the database and `BETTER_AUTH_SECRET` could read unused codes.
- **No interactive transactions:** Better Auth's own multi-step writes (e.g. enrollment:
  activate TOTP, create session, delete old session) are not atomic on D1. A partial failure
  leaves a state the user or the CLI can recover (retry enrollment / `reset-two-factor`). Our own
  related writes use one `db.batch()` (atomic) or one statement.
- **Per-email sign-in limit can be abused** to lock an account out for 15 minutes; accepted.
- **Locally `CF-Connecting-IP` is not trustworthy** (Miniflare passes client values through); in
  production Cloudflare sets it.
- Better Auth's password check compares hashes with `===` (not constant time) — negligible risk
  for scrypt outputs; noted.
- No Content-Security-Policy beyond `frame-ancestors` yet (islands use inline scripts) — ORPA-008.
- Rate-limit rows are not pruned (bounded by distinct IPs/emails); add cleanup if it grows.
- The development seed contains no accounts; `db:reset:local` deletes local accounts too.

### Owner manual acceptance (performed by the project owner, reported 2026-11-27)

These browser tests were performed **by the owner** — they are separate from the automated tests
and were not performed by an agent (no browser was available to the agent).

**Authentication — PASSED**

- Created a local Administrator account.
- Signed in with email and password.
- Completed TOTP enrollment by scanning the QR code with a real authenticator app, and verified
  the authenticator code.
- Reached the protected `/admin` page.
- Signed out, then signed in again with password + TOTP.
- Signed in with a one-time recovery code.

**Authorization — PASSED**

- Created an Editor account and signed in with it; the Editor cannot access administrator-only
  functionality, the Administrator can.
- `GET /api/admin/access-check`: Administrator **200**, Editor **403**, anonymous **401** with
  `{"error":"session_expired"}` (the anonymous 401 was confirmed in Chrome DevTools → Network).

**UI and accessibility — PASSED**

- Desktop browser functionality; mobile responsive layout and interactions.
- Keyboard navigation in the desktop layout and in the mobile layout.

**Not covered by these owner tests (still pending / not claimed):**

- Screen-reader testing (e.g. NVDA) and any formal accessibility audit (IS 5568 / WCAG) — a
  pre-release task.
- Manual re-use of an already-used recovery code (rejection of a used code is covered only by the
  automated D1 and runtime tests).
- Manual interrupted-enrollment restart (close the tab mid-setup, sign in again: the first QR code
  must stop working) — covered only by automated tests.
- Any production, staging, or deployed-environment testing (nothing is deployed).

HTTP-level flows were also verified automatically on `astro dev` and `astro preview` (see
Verification & Quality).

### Stack validation (planning, 2026-11-26 — before any auth code)

Verified in the installed `node_modules` and in the published `better-auth@1.7.26` source:

| Topic     | Finding                                                                                                                                                                                                                                              | Consequence                                                                              |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Version   | `better-auth` latest 1.7.28; with the 7-day release cooldown (`--before=2026-11-19`) → **1.7.26**. All heavy peers (ORMs, frameworks) are optional.                                                                                                  | Pinned **exactly** (the schema depends on the version).                                  |
| D1        | `database: env.DB` is detected natively (`batch`/`exec`/`prepare`) and uses a bundled Kysely `D1SqliteDialect`; `transaction = false` (no interactive transactions).                                                                                 | No ORM added by us (Kysely is Better Auth's own dependency).                             |
| Values    | sqlite mode writes `Date` with `toISOString()`, booleans as 1/0, JSON as text.                                                                                                                                                                       | Matches our UTC ISO-8601 text convention; STRICT tables work.                            |
| Runtime   | `@better-auth/utils/password` maps the `workerd` export condition to `node:crypto` scrypt; AsyncLocalStorage comes from `node:async_hooks`.                                                                                                          | Needs Node.js compatibility — default-on for compat date ≥ 2026-08-04 (ours 2026-11-16). |
| 2FA       | Sessions do not record whether 2FA was completed; enrollment `verify-totp` creates a new session but leaves other sessions alive; `trustDevice` sets a 30-day bypass cookie; TOTP secret and backup codes are stored encrypted with the auth secret. | We track per-session **assurance** ourselves and block `trustDevice`.                    |
| Sign-in   | Unknown email and wrong password return the same 401 (`INVALID_EMAIL_OR_PASSWORD`), with a dummy hash for unknown emails; `disableSignUp` → 400 `EMAIL_PASSWORD_SIGN_UP_DISABLED`.                                                                   | Anti-enumeration built in.                                                               |
| Routing   | With `prefixDefaultLocale: true`, Astro's i18n post-processor returns 404 for on-demand **pages** whose path lacks a locale prefix (`astro/dist/core/i18n/handler.js`) — except routes injected by an integration (`origin: external`).              | `/admin/*` pages are injected by an integration.                                         |
| Secrets   | `wrangler types` infers secret names from `.dev.vars` unless `secrets.required` is declared; the build copies only declared secrets (not `vars`) into `dist/server/.dev.vars`; `astro preview` reads `dist/server/.dev.vars`.                        | Declare `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` in `secrets.required`.                |
| Client IP | At the edge Cloudflare sets `CF-Connecting-IP` to the visitor's IP ([Cloudflare HTTP headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/)); locally Miniflare passes a client-sent value through.                        | Better Auth reads `cf-connecting-ip` only; tests use per-test fake IPs.                  |
| Mode      | The built Worker runs in production mode (`NODE_ENV` replaced at build); Vitest sets `test`; Better Auth relaxes several defaults outside production.                                                                                                | Every security option is set explicitly.                                                 |

### Owner decisions and adjustments (2026-11-26)

- Admin sessions last **8 hours, fixed** (no sliding refresh); revocation is immediate (no cookie
  cache).
- **Workers CPU:** password hashing is a production compatibility risk until measured. Identify
  the scrypt implementation in the Worker bundle, document parameters and timings, require a
  staging benchmark (ORPA-008), never weaken parameters; if an incompatibility is proven, stop
  and ask for an architectural decision.
- **Recoverable enrollment:** interrupted TOTP enrollment can be restarted securely; no admin
  access before verification; nothing in browser storage; recovery codes shown and confirmed
  before the final verification step.
- **No user-listing endpoint:** authorization is proven by a minimal admin-only endpoint that
  exposes no user data.
- **D1 transactions:** `db.batch()` executes its prepared statements as one atomic transaction;
  only interactive transactions are unavailable. Related security-sensitive writes go in one batch
  or one statement.
- **Rate-limit keys** are HMAC-SHA-256 (keyed with a secret-derived key), never plain or
  unkeyed hashes of emails or IPs.

### Progress log

- 2026-11-26 — Baseline verify passed; `docs/FRONTEND_GUIDELINES.md` created and required by
  `AGENTS.md`; stack validation recorded.
- 2026-11-26 — Installed with `npm install --before=2026-11-19`: `better-auth@1.7.26` (exact),
  `uqr@0.1.3`, dev `happy-dom@21.0.4`; `npm audit`: 0 vulnerabilities.
- 2026-11-26 — **Spikes passed** (draft migration on temporary databases only):
  - **B (D1, Better Auth in Node):** `getMigrations` with the snake_case mapping → nothing to
    create or add (it only warns "expected date but got TEXT": STRICT tables cannot declare a
    `date` type; Better Auth writes ISO text). Identical 401 for unknown email / wrong password;
    sign-up 400; the session hook sets `assurance` (`password` + 15 min before enrollment,
    `two_factor` + 8 h after a verified second factor); re-`enable` before verification issues a
    new secret; `enable` after enrollment → `TOTP_ALREADY_ENABLED`; `update-user` with `role` →
    `FIELD_NOT_ALLOWED`; sign-out deletes the session row; cross-origin request with cookies →
    `INVALID_ORIGIN` (also under NODE_ENV=test); secret and backup codes stored encrypted; the
    custom logger drops the email that Better Auth passes with "User not found". Better Auth's
    `verify-totp` enrollment response echoes the _old_ session token — irrelevant because our
    wrapper never returns tokens.
  - **A (workerd via `astro preview`):** build OK without extra compatibility flags (Node
    compatibility is on by default for our compatibility date); the session hook (AsyncLocalStorage)
    works; full flow sign-in → enroll → verify → `/admin` → sign-out works. Worker bundle 2.58 MiB
    raw / **0.59 MiB gzip**. The bundle uses **`node:crypto` `scrypt`** (native, from
    `@better-auth/utils/password`'s `workerd` export), not `@noble/hashes`.
  - **CPU (owner adjustment 1):** scrypt N=16384, r=16, p=1, dkLen=64 (≈ 32 MiB memory) measured
    **≈ 62 ms CPU per hash** locally (Node 24.22.3, Intel i7-1165G7; workerd uses the same
    native implementation). Every sign-in attempt costs one hash (unknown emails hash a dummy
    password). This is far above the **Workers Free 10 ms CPU limit** and well within the
    **Workers Paid default (30 s)**. Not changed (parameters never weakened). **Required before
    production:** a staging benchmark of sign-in CPU time (ORPA-008) and an owner decision on the
    Workers plan — see Open Issues.
  - **C (config):** `wrangler types --check` passes both with and without a root `.dev.vars`
    (types come from `secrets.required`); the build copies both declared variables into
    `dist/server/.dev.vars` only (`dist/client/.assetsignore` lists `.dev.vars`); preview reads
    `dist/server/.dev.vars`; `ORPA_D1_PERSIST_DIR` reaches the adapter's `persistState`.
  - **D (routing):** injected `/admin*` pages render on demand (no i18n 404); `/he`, `/en`,
    `/api/health` unchanged; unknown paths still 404; `/admin/` → 301 `/admin` (Astro core);
    the middleware skips prerendered pages.
- 2026-11-26 — Added `compatibility_flags: ["nodejs_compat_do_not_populate_process_env"]`: with
  Node compatibility on, workerd copied secrets into `process.env` and `wrangler types` declared
  them on Node's `ProcessEnv` (which broke typing of the Node test harness). Secrets now reach code
  only through `env`; the full preview flow was re-run successfully with the flag.
- 2026-11-26 — Server layer, admin UI, CLI, and all test suites implemented; D1 test findings:
  Better Auth 1.7.26 has **no TOTP replay protection** (documented under limitations); the
  5-failure account lockout works; a 30-request concurrent burst lets exactly 20 sign-in attempts
  through the per-IP limit. Manual smoke tests: `astro dev` (temp D1) full flow OK; `astro
preview` covered by `test:runtime`. Local `.wrangler` database reset with both migrations;
  `db:verify` clean.
- 2026-11-27 — **ORPA-003 formally closed.** The owner completed the browser acceptance tests
  successfully (Authentication → Owner manual acceptance). Documentation-only closure; no code
  changed after `0c52ca0`.

## ORPA-004 progress (Content Management Engine)

Specification: `docs/ORPA-004_PLAN.md` (approved 2026-11-27). This section records what is
actually implemented and verified, milestone by milestone.

| Milestone                                    | State            | Commit                                               | Verification                                                                              |
| -------------------------------------------- | ---------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 0. Baseline, docs, plan preserved            | done             | `eb6ba58`                                            | baseline `npm run verify` exit 0 (201 / 152 / 22 / 27)                                    |
| 1. Routing + D1 batch spike                  | done (throwaway) | `bea25fa`                                            | findings below; spike files deleted                                                       |
| 2. Content model library                     | done             | `8d65ca1`                                            | `npm run verify` exit 0 (237 / 152 / 22 / 27); +36 unit tests                             |
| 3. Migration 0003 + seed                     | done             | `68847da`                                            | `npm run verify` exit 0 (237 / 166 / 22 / 27); `db:reset:local` + `db:verify:local` clean |
| 4. Content API skeleton + documents          | done             | `b55c8a9`                                            | `npm run verify` exit 0 (237 / 193 / 22 / 27)                                             |
| 5. Drafts, concurrency, checkpoints          | done             | `fd97cbc`                                            | `npm run verify` exit 0 (237 / 211 / 22 / 27)                                             |
| 6. Revision history and restore              | done             | `37fb957`                                            | `npm run verify` exit 0 (237 / 221 / 22 / 27)                                             |
| 7. Publishing, unpublishing, archive, routes | done             | `8af5d8a`                                            | `npm run verify` exit 0 (237 / 242 / 22 / 27)                                             |
| 8. Translation approval and provenance       | done             | `780770f`                                            | `npm run verify` exit 0 (237 / 257 / 22 / 27)                                             |
| 9. Categories and versioned assignments      | done             | `bc3e81f`                                            | `npm run verify` exit 0 (237 / 264 / 22 / 27)                                             |
| 10. Public delivery (C1)                     | done             | `f464fa5`                                            | `npm run verify` exit 0 (248 / 264 / 24 / 39)                                             |
| 11. Close-out (docs, final verify)           | done             | this commit (`docs: close ORPA-004 implementation…`) | final `npm run verify` — Verification & Quality → ORPA-004 results                        |

### Step 1 spike findings (2026-11-27; throwaway code, deleted)

- **Public catch-all (`astro build` + `astro preview`, workerd):** a temporary
  `src/pages/[locale]/[...slug].astro` (`prerender = false`) with `'/[locale]/[...slug]'` in
  `publicRoutes` coexisted with the prerendered pages: `/he` and `/he/about` were still served as
  static assets (existing header `public, max-age=0, must-revalidate`); `/he/test-page`,
  `/he/articles/sample`, `/en/a/b/c`, `/he/a/b/c/d` reached the Worker page with D1 access and the
  page's `Cache-Control: no-store`. A Hebrew path (`/he/%D7%9E%D7%90%D7%9E%D7%A8`) arrives in
  `Astro.params.slug` **decoded** (`מאמר`) while `Astro.url.pathname` stays percent-encoded.
  `/he/test-page/` → 301 `/he/test-page` (existing `_redirects`). `/fr/x`, `/api/unknown`,
  `/api/admin/unknown`, `/admin/unknown` → 404 with an empty body from Astro's i18n
  post-processor (which replaces the page response, so our headers are not kept there) — **the
  page still runs first**, so it must reject non-locale prefixes before any DB access. `/HE/x`
  reached the page (status from our own check). Consequence: validate locale + path before
  querying; assert `no-store` only on locale-prefixed responses.
- **D1 batch semantics (Miniflare via `getPlatformProxy`):** `db.batch()` returns one result per
  statement with its own `meta.changes`; a statement that matches zero rows does **not** fail the
  batch (observed `[0, 1, …]`), so every CAS must check `meta.changes` itself. An error in a later
  statement (CHECK failure) rolled back an earlier successful UPDATE in the same batch (atomic).
  `changes()` inside a batch reflects the previous statement, but the implementation does not rely
  on it. Error texts: `D1_ERROR: UNIQUE constraint failed: document_locales.document_id,
document_locales.locale: SQLITE_CONSTRAINT…`, `… document_locales.route_path …`; foreign-key
  failures are generic (`FOREIGN KEY constraint failed`, no table name).
- **Migration forms:** `ALTER TABLE … ADD COLUMN` with a `CHECK` and with `REFERENCES … ON DELETE
RESTRICT` (default NULL) works on the STRICT tables; the CHECK and the foreign key are enforced
  on later writes; `PRAGMA foreign_key_list` lists the added single-column keys.

### Step 2 — content model library (`src/lib/content/`)

- Shared by server and browser (ESLint now applies the "no `@/server` / `cloudflare:workers`"
  rule to `src/lib/**` as well). Modules: `document-types.ts` (single source of the document type
  list; `src/server/db/schema.ts` re-exports it), `routes.ts` (slug rules, `buildRoutePath`,
  `routePathFromParams`, reserved prerendered paths derived from `src/i18n/config.ts`),
  `rich-text.ts` (Tiptap/ProseMirror JSON allowlist validator, `isSafeHref`, limits),
  `schema.ts` (Zod schemas for page / article / practice-area content v1, draft vs publish
  validation, reference collection, media publish gate, `parseStoredContent`), `upgrade.ts`
  (schema-version chain), `canonical-json.ts` (sorted-key JSON for exact idempotency comparison),
  `api.ts` (request schemas, response types, error codes, guards).
- **Validation library:** `astro/zod` (Zod 4.6.7 re-exported by Astro 7.4.13 — `export * from
'zod/v4'`); no new package (owner-approved).

### Step 3 — migration `0003_content_engine.sql`

- Additive migration exactly as specified in the plan §4 (columns, triggers, views, indexes); see
  `docs/DATABASE.md` → "Content engine additions". `migrations.test.ts` exact lists extended; new
  `tests/db/content-migration.test.ts` (14 tests: columns, CHECKs, every trigger, both freshness
  views including the owner's H5/E3/H6 scenario at SQL level, and 0003 applied on top of a
  0001 + 0002 database with legacy rows). ORPA-002 suites (`revisions`, `translations`,
  `constraints`) pass unchanged; `data-access.test.ts` only got the new seed content.
- `tests/db/helpers.ts#createTestDatabase` gained a `prepare` option (build an older schema
  before the Miniflare proxy opens).
- Dev seed rewritten to schema-v1 canonical content with approval tuples and provenance;
  `document_categories` no longer seeded (deprecated).
- **Local database reset (side effect, 2026-11-27):** `npm run db:reset:local` was run to load
  0003 + the new seed. It **deleted the local accounts** created for the ORPA-003 owner
  acceptance. Recreate them before manual testing:
  `npm run auth:accounts:local -- create --email … --name … --role admin|editor`, then enroll
  TOTP again. (Lesson recorded: apply new migrations to an existing local DB with
  `npm run db:migrate:local`, which keeps accounts.) Result after the reset: 3 migrations,
  seed loaded, `db:verify:local` → `quick_check` ok and all 13 checks empty.

### Step 4 — content API skeleton and document operations

- One thin route `src/pages/api/admin/content/[...path].ts` → `handleContentRequest`
  (`src/server/content/handler.ts`). The middleware already classifies
  `/api/admin/content/[...path]` as protected (deny by default: full 2FA session, role from D1,
  same-origin for non-GET). Inside: allowlist route table with a permission per entry
  (`contentRoutes`, compared with the documented matrix in `tests/db/content-http.test.ts`),
  unknown path 404, wrong method 405 + `Allow`, `authorize()`, per-user write limit
  (`content-write:user`, 1200 per 15 minutes, existing HMAC-keyed D1 limiter), JSON body ≤ 300 KiB
  with exact keys, stable error codes, admin security headers, fail closed (503) without config.
- Operations: create/list/read documents (client-id idempotency, typed routes, reserved and taken
  routes, keyset pagination, title search with literal `%`/`_`), create locales (independent or a
  translation started from the source's published revision, `copy` / `blank`), read a locale's
  draft. Every batch follows the precondition rule (plan §0b.3).
- Tests: `tests/db/content-documents.test.ts`, `tests/db/content-http.test.ts` (27 tests,
  including a real Better Auth two-factor session resolved from D1); helper
  `tests/db/content-helpers.ts`.

### Step 5 — draft saving, concurrency, and checkpoints

- `src/server/content/drafts.ts` (`saveDraft`), retention in `src/server/content/revisions.ts`
  (`pruneCheckpoints`, `revisionReferences`, `CHECKPOINT_RETENTION = 30`), route
  `PUT locales/:localeId/draft` (`content.edit`). Behaviour: `docs/DATABASE.md` → "Autosave and
  idempotency" and "Checkpoints and retention".
- Found while testing: reusing the **latest** `saveId` with a base equal to the current version
  applied as a new save; fixed — a request whose `saveId` equals the stored `draft_save_id` is
  classified (replay or `idempotency_key_reused`) before any write.
- Tests: `tests/db/content-drafts.test.ts` (18): CAS, invalid content without echo, lost-response
  replay, retry after a newer save (409, newer content intact), key reuse (content or base),
  key-order independence, 5 concurrent saves → exactly one winner, concurrent duplicates → both
  200 for the same version, archived refusal + truthful replay, published revision untouched,
  15-minute auto checkpoints, session-end capture, FK-coverage introspection, retention (30 +
  referenced, audited counts), pruning failure never fails a save, approval invalidated by a save.

### Step 6 — revision history and restoration

- `src/server/content/revisions.ts`: `createCheckpoint` (manual, idempotent per draft version),
  `listRevisions` (metadata only, newest first, keyset on `revision_number`, `isLive`,
  `wasLiveAtLastArchive`), `getRevision` (content upgraded to the current schema),
  `restoreRevision` (idempotent by `requestId`) on top of `replaceDraft` — the shared one-batch
  draft replacement (safety checkpoint, optional marker, `updated_at`, audit, CAS update last)
  that the translation hook reuses later. Routes: `POST locales/:id/checkpoints`,
  `GET locales/:id/revisions`, `GET locales/:id/revisions/:revisionId`,
  `POST locales/:id/revisions/:revisionId/restore` (all `content.edit`).
- Tests: `tests/db/content-revisions.test.ts` (10): manual checkpoint idempotency + audit, stale
  / archived refusals with unchanged tables, pagination and filters, per-locale isolation of
  revision reads, restore → new version with `before_restore` + `restore` rows and untouched
  history/publication, replay and key reuse, restore vs autosave race (exactly one wins), and an
  FK failure inside the batch (pruned source) applying nothing.

### Step 7 — publishing, unpublishing, archiving, and route protection

- `src/server/content/publishing.ts`: `publishLocale`, `unpublishLocale` (owner clarification 1:
  `expectedPublishedRevisionId`, `409 publication_conflict`), `archiveDocument` /
  `unarchiveDocument`, `changeRoute` (owner clarification 2: `expectedRoutePath`,
  `409 route_conflict`; permanent `409 route_locked` once any revision was published). Routes:
  `POST documents/:id/archive|unarchive` (`content.archive`), `POST locales/:id/publish|unpublish`
  (`content.publish`), `PATCH locales/:id/route` (`content.edit`). `collectReferences` now returns
  locations for categories and documents (precise publish issues).
- Every batch follows the precondition rule (clarification 3): the primary statement's
  `meta.changes` decides; dependent statements are conditioned on the same precondition or the
  new row's id; zero changes → classification, never success.
- Tests: `tests/db/content-publishing.test.ts`, `tests/db/content-archive-routes.test.ts`
  (immutable copy of the stored draft, one-language publication, idempotent and concurrent
  publishes → one revision, conflict blocks publication, publish vs autosave race, atomicity
  via a failing audit insert, publish validation incl. media gate and references, stale /
  repeated / racing unpublish never cancels a newer publication, archive history and live
  revisions, writes refused while archived, unarchive without republication, deliberate
  restore-then-publish of the previously live revision, route CAS / concurrent edits / lock after
  publish, unpublish, and archive / publish-vs-route race / reserved / taken / invalid).

### Step 8 — translation approval and publication provenance

- `src/server/content/translations.ts`: `approveTranslation`, `detachTranslation`,
  `applyTranslationDraft` (server hook for a future provider; reuses `replaceDraft`). Routes
  `POST locales/:id/translation/approve|detach` (`translations.review`). Behaviour:
  `docs/DATABASE.md` → "Translation review in the content API".
- API responses expose `translation.review.state` (`required` / `approved`),
  `draftSourceIsCurrent`, and `translation.published.isOutdated` (same rule as the
  `published_translation_freshness` view); `ai_draft` never appears in responses (tested).
- Tests: `tests/db/content-translations.test.ts` (17): copy start, publish blocked before review,
  exact-version approval (+ idempotency, audit once), `source_changed`, edit after approval →
  re-approval required with the live revision unchanged, approval vs autosave race never
  publishes unreviewed content, legacy `approved` row fails closed, the owner's **H5/E3/H6
  scenario through the API**, re-approval without content change, `translation_outdated`
  acknowledgement, unchanged source republish keeps freshness, detach, restore of a published
  translation revision restores its source linkage, `not_translation`, and the provider hook
  (manual edits preserved in `before_translation`, replay, conflict, validation).

### Step 9 — category management and versioned assignments

- `src/server/content/categories.ts` (definitions), `src/server/content/public.ts`
  (`listPublished`: published, non-archived documents of one type/locale; category filter on the
  published snapshot; active categories only). Routes: `GET categories` (`content.edit`),
  `POST categories`, `PATCH categories/:id`, `POST categories/:id/archive|unarchive`
  (`content.publish`). See `docs/DATABASE.md` → "Categories".
- Tests: `tests/db/content-categories.test.ts` (7): definitions CRUD + audit, idempotency, slug
  collisions, invalid values, archive/unarchive; draft re-assignment invisible until publish,
  he/en independence, archived categories hidden, unpublished/archived articles excluded,
  publishing to an archived category refused.

### Step 10 — minimal public CMS delivery (C1 hybrid)

- **Route** `src/pages/[locale]/[...slug].astro` (`prerender = false`, imports `env` like the API
  routes): validates locale + path before any DB access (`routePathFromParams`), reads only
  `getPublishedByRoute` (published revision of a non-archived document), renders with
  `BaseLayout` + `src/components/content/ContentPage.astro`; `Cache-Control: no-store` on every
  response it produces; identical localized 404 (noindex) for unknown / unpublished / archived;
  503 with `Retry-After` if D1 fails (error name logged only). `'/[locale]/[...slug]'` is in
  `publicRoutes` (`src/server/auth/access.ts`). Prerendered `index.astro` / `about.astro` still
  win for `/he`, `/en`, `/he/about`, `/en/about` (reserved for CMS routes; build test).
- **Renderers** (`src/components/content/`): `RichText` → `RichTextBlock` (recursive) →
  `RichTextInline` / `Marked`, `Sections`, `ContentAction`, `ContentPage`. Auto-escaped, no
  `set:html`, links re-checked with `isSafeHref` (`rel="noopener noreferrer"` for external),
  images and media never rendered (media gate), sections carry `data-section-id` for future
  inline editing. Practice-area / article lists and the contact block render only their heading
  and intro (filled in by ORPA-005).
- **Layout:** `BaseLayout` gained `routes` (published localized paths → canonical, hreflang via
  `getPublishedAlternateLinks`, language switcher with fallback to the other locale's home) and
  `noindex`; static pages are unchanged (prop omitted). New UI strings `content.*` (he + en).
- **Tests:** component `tests/components/content/ContentPage.test.ts` (escaping, nodes/marks,
  links, media never rendered, sections, categories, layout canonical/hreflang/noindex), unit
  (`getPublishedAlternateLinks`, route classification incl. the public pattern), build (prerendered
  pages = reserved routes; no content-engine code in `dist/client`), runtime
  `tests/runtime/content.test.ts` on `astro preview` with a temp D1 and a CLI-created editor
  (`accounts.content` added to the runtime harness): anonymous 401, cross-origin 403, drafts never
  public, **publish visible on the next request** with `no-store`, newer draft not visible until
  published, route lock, approved English translation with correct hreflang/switcher, archive →
  404 / unarchive → still 404 / explicit publish → 200, Hebrew slug, trailing-slash 301,
  non-locale 404s, static pages and `/_astro/*` keep their cache headers.

### ORPA-004 owner acceptance checklist (to be performed by the owner — NOT performed by an agent)

No admin UI exists for content yet (ORPA-006), so manual acceptance uses the API from the browser
(DevTools console on `http://localhost:4321/admin` after signing in, so the session cookie and the
same-origin `Origin` header are sent) plus normal page visits. Setup: `.dev.vars` filled; recreate
local accounts (`npm run auth:accounts:local -- create …`, the Step 3 reset deleted them); `npm run
dev`; sign in with TOTP.

1. Create an article: `fetch('/api/admin/content/documents', {method: 'POST', headers:
{'content-type': 'application/json'}, body: JSON.stringify({id: crypto.randomUUID(), type:
'article', locale: 'he', slug: 'test-article'})}).then(r => r.json())`.
2. Save a draft with `PUT /api/admin/content/locales/<localeId>/draft`
   (`{baseVersion: 0, saveId: crypto.randomUUID(), content: {...}}`); open
   `/he/articles/test-article` → **404** (drafts are private).
3. Publish (`POST …/locales/<id>/publish {expectedDraftVersion: 1}`) → reload the page → content is
   visible **immediately**, no build. Check `Cache-Control: no-store` in DevTools → Network.
4. Save a newer draft → the page still shows the published text; publish again → new text appears.
5. Send the same save twice with the same `saveId` → second answer `replayed: true`; save from a
   stale `baseVersion` → `409 draft_conflict`.
6. Add an English translation (`POST …/documents/<id>/locales` with `translation: {sourceLocale:
'he', mode: 'copy'}`), try to publish → `409 translation_review_required`; approve
   (`…/translation/approve`) → publish → the Hebrew page's language switcher links to the English
   page; the English page is LTR.
7. Archive the document → both pages 404; unarchive → still 404; publish again → visible.
8. Try to change the route of a published locale → `409 route_locked`.
9. Visual check of the minimal renderer (Hebrew RTL / English LTR, desktop and mobile widths,
   keyboard navigation) — design is ORPA-005, only correctness is expected here.
10. Optional: `npm run db:inspect:local` / `npm run db:verify:local` after the session.

### ORPA-004 owner acceptance (2026-11-27)

The owner reports that manual acceptance **passed** (22 scenarios, run in Chrome with DevTools
against the content API on the local Workers + D1 runtime). Recorded as owner-reported evidence — an
agent did not repeat it. Covered: document creation (he/en), drafts and autosave, compare-and-set
conflicts (`draft_conflict`, stale publish/unpublish), publishing visible on the next request,
translation approval and freshness, revision history and restore, archive/unarchive (never
republishes), and unpublish/republish. Final observed local state: Hebrew article at draft version
4, published revision number 6, public route 200; English page 404 by design (unpublished).

Closure audit (agent, 2026-11-27): `npm run verify` exit 0 on `d42e6f2`; requirements A–G traced to
tests with no blocking defect; the one test gap found (a published English translation when its
Hebrew source is unpublished) was closed with three regression tests in
`tests/db/content-translations.test.ts` and revealed no defect. The accidental zero-byte root file
`null)` (untracked, unreferenced) was removed. Production Cloudflare resources have not been
provisioned and nothing has been deployed.

### Progress log

- 2026-11-27 — Owner approved the ORPA-004 plan (Revision 2 + final clarifications: safe
  concurrent unpublish with `expectedPublishedRevisionId`, route updates with `expectedRoutePath`,
  CAS writes that never succeed/audit on zero changes, media milestone dependency). Baseline
  `npm ci` was not re-run: `npm ls --depth=0` matched `package-lock.json` (only the two known
  optional "extraneous" WASM packages). Baseline `npm run verify` exit 0.

## Environment & Setup

- **Requirements:** Windows 10/11, Node.js 24 LTS (≥ 24.16), npm 11, Git. No external services,
  no Cloudflare account needed for local work.
- **Install:** `cd "C:\Users\nadav\Desktop\Orpa - website\ORPA"` then `npm ci`.
- **Local database:** `npm run db:reset:local` (migrations + development seed into
  `.wrangler/state/v3/d1/`, git-ignored). Details and all `db:*` commands: `docs/DATABASE.md`.
- **Run:** `npm run dev` → <http://localhost:4321> (workerd; `/api/health` uses local D1).
  `npm run build` then `npm run preview` for the production-like runtime.
- **Admin sign-in locally:** fill `.dev.vars` and create accounts — see Authentication → Local
  setup and account provisioning.
- **Commands:** `npm run check`, `lint`, `format` / `format:check`, `test` (unit + component),
  `test:db`, `test:build` (after build), `test:runtime` (after build), `cf-typegen` /
  `cf-typegen:check`, `verify` (everything, in order), `auth:accounts:local` (local accounts).
- **Environment variables (Worker, git-ignored `.dev.vars`):** `BETTER_AUTH_SECRET` (≥ 32 random
  characters) and `BETTER_AUTH_URL` (site origin, e.g. `http://localhost:4321`). Without them the
  public site works and auth/admin routes answer 503. Names only in `.dev.vars.example`.
  `ORPA_D1_PERSIST_DIR` is used only by the runtime test harness.
- **Tests and `.dev.vars`:** `test:db` creates its own fake secrets; `test:runtime` temporarily
  replaces `dist/server/.dev.vars` with test values and restores it afterwards.
- **Windows notes:** quote the path (it contains spaces); if PowerShell blocks `npm.ps1`, use
  `npm.cmd`. Telemetry: Astro (`npx astro telemetry disable`), wrangler
  (`WRANGLER_SEND_METRICS=false` or `npx wrangler telemetry disable`).
- **Recovery:** README → Recovery; local DB: `npm run db:reset:local`.

### Assets outside the repository (left untouched)

- `C:\Users\nadav\Desktop\Orpa - website\logo.avif` — logo (future branding, ORPA-005)
- `C:\Users\nadav\Desktop\Orpa - website\profileImage.avif` — profile photo (future, ORPA-005)

## Verification & Quality

### ORPA-004 results (2026-11-27, Windows 11, Node 24.22.3)

| Command / check                                 | Result                                                                                                                                                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline `npm run verify` on `072630a` (before) | Pass — exit 0 (201 / 152 / 22 / 27)                                                                                                                                                                             |
| `npm run format:check`                          | Pass — "All matched files use Prettier code style!"                                                                                                                                                             |
| `npm run lint`                                  | Pass — 0 problems                                                                                                                                                                                               |
| `npm run cf-typegen:check`                      | Pass — "Types at worker-configuration.d.ts are up to date" (`wrangler.jsonc` unchanged)                                                                                                                         |
| `npm run check`                                 | Pass — 0 errors / 0 warnings / 0 hints                                                                                                                                                                          |
| `npm test` (unit + component)                   | Pass — 21 files, **248/248** (201 before + 47 new)                                                                                                                                                              |
| `npm run test:db`                               | Pass — 18 files, **267/267** (152 before + 112 + 3 closure tests; ~197 s)                                                                                                                                       |
| `npm run build`                                 | Pass — 4 pages prerendered (the reserved routes) + Worker                                                                                                                                                       |
| `npm run test:build`                            | Pass — **24/24** (22 before + 2 new)                                                                                                                                                                            |
| `npm run test:runtime` (astro preview, workerd) | Pass — 3 files, **39/39** (27 before + 12 content E2E); temp D1; no leftover processes                                                                                                                          |
| `npm run verify` (all of the above, final run)  | **Pass — exit 0**                                                                                                                                                                                               |
| `npm audit`                                     | 0 vulnerabilities (no dependency added in ORPA-004)                                                                                                                                                             |
| Local DB (`db:migrations:list` / `db:verify`)   | No pending migrations; `quick_check` ok, all 13 checks empty                                                                                                                                                    |
| Manual `astro dev` smoke test (seeded local D1) | Published article 200 + `no-store`, draft text absent, category shown, hreflang he only; unpublished translation, archived practice area, unknown path 404; `/he/about` still static; content API anonymous 401 |
| Secret scan (files changed since `072630a`)     | Clean; `.dev.vars`, `.wrangler/`, `dist/` ignored                                                                                                                                                               |
| Browser acceptance (owner)                      | **Passed 2026-11-27 (owner-reported, 22 scenarios)** — see "ORPA-004 owner acceptance"; not performed by an agent                                                                                               |

- **Failed along the way (all fixed):** a reused latest `saveId` with a matching base applied as a
  new save (fixed: classified before any write; test added); a test helper defaulted a missing
  session to "signed in" (fixed); two test fixtures were wrong (restore safety checkpoint skipped
  because a fake published revision claimed the same draft version; retention references set up
  in an order that let the marker itself be pruned); the route-classification test of ORPA-003
  flagged the new on-demand routes (extended); `astro check` flagged a loosely typed test helper.
  Incidents: a temporary API route file had to be moved out while Step 3's verify was running;
  `db:reset:local` deleted the local accounts (Step 3 notes).

### ORPA-003 results (2026-11-26, Windows 11, Node 24.22.3)

| Command / check                                 | Result                                                                                                    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Baseline `npm run verify` on `1dfd62a` (before) | Pass — exit 0 (52 / 97 / 18 / 14 tests)                                                                   |
| `npm run format:check`                          | Pass                                                                                                      |
| `npm run lint`                                  | Pass (0 problems)                                                                                         |
| `npm run cf-typegen:check`                      | Pass — identical with and without a root `.dev.vars`                                                      |
| `npm run check`                                 | Pass — 93 files, 0 errors / 0 warnings / 0 hints                                                          |
| `npm test` (unit + component)                   | Pass — 17 files, **201/201** (52 existing + 149 new; islands run in happy-dom)                            |
| `npm run test:db`                               | Pass — 9 files, **152/152** (97 existing + 55 new; Better Auth against real temporary D1; ~92 s)          |
| `npm run build`                                 | Pass — 4 pages prerendered + Worker (0.59 MiB gzip); no admin page prerendered                            |
| `npm run test:build`                            | Pass — **22/22** (18 existing + 4 new)                                                                    |
| `npm run test:runtime` (astro preview, workerd) | Pass — 2 files, **27/27** (14 existing + 13 new auth E2E); temp D1; no leftover `workerd` processes       |
| `npm run verify` (all of the above, in order)   | **Pass — exit 0**                                                                                         |
| `npm run db:reset:local` + list/inspect/verify  | 2 migrations applied (23 + 10 statements) + seed; "No migrations to apply!"; `quick_check` ok, 0 rows     |
| Manual `astro dev` smoke test (temp D1)         | `/he` 200, `/api/health` 200, `/admin` 302, sign-in → setup → enroll → `/admin` 200, editor 403, sign-out |
| Manual `astro preview` spike (temp D1)          | Full flow incl. cross-origin 403, sign-up 404, generic 401, security headers, `/admin/` 301               |
| Leak checks                                     | Secret scan clean (only public example TOTP keys in tests); `.dev.vars`, `dist/`, `.wrangler/` ignored    |
| `npm audit`                                     | 0 vulnerabilities                                                                                         |
| Browser acceptance (desktop, mobile, keyboard)  | **Performed by the owner, passed** (2026-11-27) — see Authentication → Owner manual acceptance            |
| Screen-reader testing / accessibility audit     | **Not performed** — pre-release task                                                                      |

- **Failed along the way (all fixed):** `astro check` flagged `dir` on an `<svg>` (removed) and
  React 19.3's deprecated `FormEvent` (→ `SubmitEvent`); the generated `NodeJS.ProcessEnv` typing
  broke the Node test harness (→ `nodejs_compat_do_not_populate_process_env`, decision 21); the
  first full `verify` failed in `astro check` on four test typings (explicit types added; a
  happy-dom helper used `append`, which collides with workerd's global `Element` type →
  `appendChild`); the second failed in ORPA-002's `migrations.test.ts`, whose exact lists of
  migrations/tables/indexes did not include migration 0002 (lists extended, exact equality kept;
  the RESTRICT check now covers the auth tables).

### ORPA-002 results

ORPA-002 results, 2026-11-26, Windows 11, Node 24.22.3 (ORPA-001 results: `docs/TASKS.md`).

| Command / check                                 | Result                                                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Baseline `npm run verify` on `bd410d0` (before) | Pass — exit 0                                                                                  |
| `npm run format:check`                          | Pass                                                                                           |
| `npm run lint`                                  | Pass (0 problems)                                                                              |
| `npm run cf-typegen:check`                      | Pass — "Types at worker-configuration.d.ts are up to date"                                     |
| `npm run check`                                 | Pass — 42 files, 0 errors / 0 warnings / 0 hints                                               |
| `npm test`                                      | Pass — 6 files, 52/52 (29 ORPA-001 + 23 new)                                                   |
| `npm run test:db`                               | Pass — 5 files, 97/97 (fresh temp D1 per file; ~35 s)                                          |
| `npm run build`                                 | Pass — 4 pages prerendered + Worker; `_redirects` has `/ /he 302` + 8 locale 301 rules         |
| `npm run test:build`                            | Pass — 18/18                                                                                   |
| `npm run test:runtime` (astro preview, workerd) | Pass — 14/14; no leftover `node`/`workerd` processes                                           |
| `npm run verify` (all of the above, in order)   | Pass — exit 0                                                                                  |
| `npm run db:reset:local`                        | Pass — 23 schema statements + 16 seed statements                                               |
| `npm run db:migrations:list:local`              | "No migrations to apply!"                                                                      |
| `npm run db:inspect:local` / `db:verify:local`  | 23 schema objects, 1 migration, seed counts; `quick_check` ok, all checks 0 rows               |
| Manual `astro dev` (:4330)                      | `/he`, `/en`, about pages 200 with correct `lang`/`dir`/switcher; `/api/health` 200 (local D1) |
| Manual `astro preview` (:4329)                  | See "URL behaviour by environment" table                                                       |
| Shared local DB                                 | wrangler CLI, `astro dev`, and `astro preview` all used the same `.wrangler/state/v3/d1` file  |
| Leak checks                                     | Secret scan clean; `.wrangler/`, `dist/`, `.dev.vars`, `*.sqlite` git-ignored and unstaged     |
| `npm audit`                                     | 0 vulnerabilities                                                                              |

- **Failed along the way (all fixed):** `npm test` crashed at startup once the adapter was added
  (vite plugin + Vitest) → adapter skipped under Vitest (decision 11). `db:inspect` failed with
  "too many terms in compound SELECT" (D1 limit) → scalar subqueries / separate statements. One
  migrations test asserted the wrong foreign key (column in two composite keys) → assertion fixed
  to compare the full key list. Lint `preserve-caught-error` in the runtime harness → `cause`
  added. Preview suggested static `_redirects` rules before placeholders → rules reordered.
- **Known bugs:** none. **Dev-only difference:** `/` is 301 in `astro dev` (302 elsewhere).
- **Technical debt:** no a11y linter; placeholder content and `ReactIslandDemo` to remove; no
  custom 404 page; React runtime (~213 KB before compression) on pages with islands.
- **Unverified assumptions:** production Cloudflare behaviour (expected to match preview; nothing
  deployed).

## Recent Changes

- **ORPA-004** (closed 2026-11-27: implemented, automatically verified, owner-accepted): see
  "Implemented in ORPA-004" and "ORPA-004 progress". `verify` itself is unchanged — new tests live
  in the existing suites; the runtime harness gained an editor account (`accounts.content`) and the
  build-output config the `@` alias. Commits `eb6ba58` … `f464fa5` plus the close-out commit.
- **ORPA-003** (completed, owner-accepted): see "Implemented in ORPA-003" above and
  "Authentication (ORPA-003)". `verify` itself is unchanged — the new tests live in the existing
  suites (`npm test`, `test:db`, `test:build`, `test:runtime`), whose harnesses were extended.
- **ORPA-002:** see "Implemented in ORPA-002" above; build output in `dist/client` +
  `dist/server`.
- **Commits:** local `main` only, no remote, nothing pushed. ORPA-001: `bd410d0`
  (`chore: ORPA-001 project foundation`). ORPA-002: `1dfd62a`
  (`feat: ORPA-002 cloudflare and database foundation`). ORPA-003 implementation: `0c52ca0`
  (`feat: ORPA-003 authentication and authorization`). ORPA-003 closure (documentation only):
  `docs: close ORPA-003 and record owner acceptance` — the commit directly after `0c52ca0`
  (`git log --oneline`).

## Open Issues & Blockers

- **Blockers:** none. The items below are release considerations for the staging/production
  phase, **not blockers for local development**; the project is **not production-ready**.
- **Open production / release risks (all still open after ORPA-003):**
  1. **Workers CPU compatibility of Better Auth password hashing** — ≈ 62 ms CPU per hash measured
     locally; the Workers Free CPU limit needs further evaluation; a **staging benchmark is
     mandatory** before release; **Cloudflare plan decision pending** (details below).
  2. **TOTP replay protection** within the accepted time window (Better Auth 1.7.26 has none).
  3. **Recovery codes are encrypted, not stored as one-way hashes.**
  4. **Better Auth multi-step operations may lack transaction-level atomicity** (D1 has no
     interactive transactions; our own writes use atomic `db.batch()`).
  5. **No full Content Security Policy** yet (only `frame-ancestors`).
  6. **Production secrets, account provisioning, monitoring, and deployment** remain pending
     (ORPA-008, with owner approval).
  7. **Full accessibility review, including screen-reader testing,** remains a pre-release task.
- **ORPA-004 release considerations (open):**
  1. **Public CMS pages depend on the Worker + D1 at request time** (C1, `no-store`): a D1 outage
     makes CMS pages answer 503 (static pages unaffected); D1 location hint near Israel and the
     render CPU cost must be measured in staging together with the sign-in benchmark (ORPA-008).
     Edge caching with purge-on-publish is a separate future decision.
  2. **Published URLs are locked** (`route_locked`) until a redirect mechanism exists (ORPA-007).
  3. **`document_categories` is deprecated** but still exists (dropping it needs owner approval).
  4. **Republishing identical content creates a new source revision id**, so translations show
     "outdated" until re-approved and republished (id-based freshness, by design).
  5. **Local accounts were deleted** by the Step 3 `db:reset:local`; recreate them for manual
     testing (see the ORPA-004 owner acceptance checklist).
  6. **Editor and Administrator hold identical content permissions** (by design); the matrix is
     tested, but a future role split needs role-specific tests.
  7. **Home/about cutover to the CMS** and **R2 media delivery** are ORPA-005 decisions (below and
     `docs/ORPA-004_PLAN.md` §3); the Workers CPU benchmark for rendering and sign-in remains an
     ORPA-008 gate.
- **Media dependency (owner, 2026-11-27):** ORPA-004 blocks publishing any media reference (no
  R2 and no delivery route exist; a `media_assets` row alone does not prove an image can be
  served). Production-quality public pages with images require an operational media delivery
  solution (R2 uploads + delivery) **before ORPA-005 is completed**; **before ORPA-005
  implementation starts, reassess** whether media must be implemented earlier than scheduled.
- **Decisions requiring owner input:**
  - **Cloudflare Workers plan before production (ORPA-003 finding).** Password hashing (Better
    Auth scrypt, N=16384/r=16/p=1) costs ≈ 62 ms CPU per sign-in attempt locally — above the
    Workers Free 10 ms CPU limit, within Workers Paid (30 s default). Required in ORPA-008: a
    staging benchmark of sign-in CPU time, then the owner chooses the plan (Workers Paid is the
    expected answer). Weakening the hashing parameters is not an option (owner instruction).
  - Confirm URL policy (no trailing slash) against the current Wix URL list during ORPA-007.
  - Optional: API trailing slashes are normalized by Astro core (GET 301, other methods 308).
    If API slash variants should instead return 404, that needs custom handling (ORPA-003+).
  - Choose the provisioning approach for the editor account in staging/production (recommended:
    invite flow in ORPA-006; see Authentication → Staging / production provisioning).
- **Resolved by the owner on 2026-11-26:** ORPA-001 accepted; ORPA-002 approved (local-only);
  root `/` → 302 `/he`; canonical URLs without trailing slash, slash variants → 301; the three
  ORPA-002 plan adjustments; ORPA-003 plan approved with adjustments (8-hour fixed sessions,
  CPU-risk handling, recoverable enrollment, no user-listing endpoint, D1 batch wording, HMAC
  rate-limit keys).
- **Resolved in ORPA-003:** actor columns stay soft references to `users.id` (decision 17).
- **Concerns / notes for later tasks:**
  - Security limitations of the auth layer (TOTP replay window, encrypted-not-hashed recovery
    codes, non-atomic Better Auth flows, no CSP yet): Authentication → Security limitations.
  - Future admin APIs: rely on the middleware guard, call `authorize()` with a permission, keep
    state-changing requests same-origin JSON; add new public routes to `access.ts` only on purpose.
  - Admin UI is Hebrew only for now (`locale: 'he'` in `src/admin/pages/*`); English strings exist.
  - Regenerating recovery codes from the UI is not built (`generate-backup-codes` is not exposed);
    today: `reset-two-factor` + re-enrollment. Candidate for ORPA-006.
  - `GET /api/health` is public by design (constant query, no data). Keep it free of details.
  - Trailing-slash 301 rules cover prerendered pages up to 3 segments after the locale; deeper
    prerendered pages would get Cloudflare's 307 (extend `maxDepth` if ever needed).
  - Remote D1 + deploy will need: `wrangler d1 create` (owner approval), the real `database_id`
    in `wrangler.jsonc`, `--remote` migration runs, secrets via `wrangler secret put`.
- **Pending technical work — accessibility:** add an a11y lint plugin once one supports
  ESLint 10 (or evaluate `eslint-plugin-jsx-a11y-x`); full IS 5568 / WCAG audit in ORPA-005/008.
- **Risks:** very new tool majors (Astro 7, Vite 8, ESLint 10, Vitest 5, adapter 14); beta
  miniflare pinned by the vite plugin; experimental Container API; TS 7 migration later.

## Next Steps

- **ORPA-003:** closed — nothing remains to do for it (release gates are listed under Open
  Issues & Blockers).
- **ORPA-004:** closed — nothing remains to do for it (deferred follow-ups are listed under
  Open Issues & Blockers → "ORPA-004 release considerations").
- **Before ORPA-005 starts (owner decision required):** reassess whether R2 uploads + media
  delivery must be implemented before or within ORPA-005 (public pages with images need it), and
  plan the home/about cutover (`docs/ORPA-004_PLAN.md` §3). Do not start ORPA-005 without
  explicit owner instruction.
- **Before production (ORPA-008):** Workers plan decision + sign-in CPU benchmark on staging;
  production secrets; first-admin provisioning procedure (all with owner approval).

## Instructions for the Next Agent

1. Read `AGENTS.md`, this file, `docs/TASKS.md`, and `docs/DATABASE.md`. Run `git status` and
   `git log --oneline`.
2. Run `npm ci` then `npm run verify`; it must exit 0 before you change anything. If it does not,
   record the failure here first. (`verify` starts and stops `astro preview` itself.)
3. Do not start ORPA-005 (or any task) without explicit owner instruction. Read
   `docs/FRONTEND_GUIDELINES.md` before any frontend work.
4. **Do not change:** the locale list location (`src/i18n/config.ts`), the URL shape
   (`trailingSlash: 'never'` + `build.format: 'file'`), the redirect policy (302 root, 301
   locale-scoped slash rules, none for `/api`), TypeScript 6.0.x pin, the exact wrangler and
   better-auth pins (see stack), LF line endings, the brand names, the accessibility baseline, or
   the commit convention (no `Co-Authored-By`).
5. Never create `src/fetch.ts`; never put non-route `.md` files under `src/pages/`; never put
   admin pages in `src/pages/admin/` (inject them, decision 22).
6. D1: every command `--local`; never edit an applied migration; no remote resources or deploys
   without owner approval. Run `npm run cf-typegen` after changing `wrangler.jsonc`.
7. **Authentication:** never expose Better Auth's handler directly or add an endpoint to the
   allowlist without tests; never accept roles/permissions from the browser; never log request
   bodies, tokens, codes, or secrets; never weaken password hashing; keep 2FA mandatory.
8. **Content engine (ORPA-004):** follow AGENTS.md → "Content engine rules" — one batch with one
   shared precondition per write (never succeed or audit on zero changes), published revisions
   immutable, public reads only through `src/server/content/public.ts`, version-bound translation
   approval, routes locked after first publication, never `set:html` for content, content schema
   changes through `src/lib/content/upgrade.ts`, new endpoints only via `contentRoutes` + the
   matrix test.
