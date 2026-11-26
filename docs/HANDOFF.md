# HANDOFF.md — Project State & Continuity

> Main source of truth for the current project state. **Last updated: 2026-11-26**, at the end of
> ORPA-002. If anything here disagrees with the repository, trust the repository and fix this file.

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

All dependencies were installed with a 7-day release cooldown (`npm install --before=…`; ORPA-002
used `--before=2026-11-19`). `npm audit`: 0 vulnerabilities (2026-11-26). `npm ls` labels the
optional WASM fallbacks `@img/sharp-wasm32` and `@napi-rs/wasm-runtime` as "extraneous"; both are
`optional: true` in the lockfile and harmless.

**Why wrangler is pinned exactly to 4.163.0:** `@cloudflare/vite-plugin` 1.70.0 (used by the
adapter for `astro dev`/`preview`) depends on exactly `wrangler@4.163.0`. Pinning the top-level
`wrangler` to the same version dedupes the tree to **one** wrangler/miniflare/workerd, so the D1
CLI (migrations) and the dev/preview runtime use the same local database engine and file
(verified: same SQLite file in `.wrangler/state/v3/d1/`). When upgrading the adapter, move
`wrangler` to whatever its vite plugin pins. No `@cloudflare/workers-types`: `wrangler types`
generates the runtime types.

### Important configuration decisions

- `site: 'https://orpadolev.com'` (absolute canonical/hreflang URLs only).
- `trailingSlash: 'never'` + `build.format: 'file'` → `dist/client/he.html`,
  `dist/client/en/about.html`; URLs `/he`, `/en/about`.
- **Cloudflare adapter** (`astro.config.ts`): default static output — every page is
  **prerendered**; only routes exporting `prerender = false` (currently `src/pages/api/health.ts`)
  run in the Worker. `imageService: 'passthrough'` (no Images binding; image strategy is ORPA-005)
  and `session: false` (no SESSION KV binding; Better Auth will keep sessions in D1). Both avoid
  bindings that a future deploy would auto-provision. The adapter is **skipped when
  `process.env.VITEST` is set** (see decision 11).
- **Root redirect:** Astro `redirects: { '/': { status: 302, destination: '/he' } }` → emitted by
  the adapter into `dist/client/_redirects` (`/ /he 302`).
- **Trailing-slash redirects:** integration `src/integrations/trailing-slash-redirects.ts`
  appends locale-scoped 301 rules to `dist/client/_redirects` at build time (decision 10).
- **`wrangler.jsonc`:** `name: orpa-dolev-website`, `compatibility_date: 2026-11-16` (the
  installed workerd's date), D1 binding `DB` (`database_name: orpa-dolev`, `migrations_dir:
migrations`), **no `database_id`** (not needed locally; verified). The adapter adds `main` and
  the `ASSETS` binding itself. No `compatibility_flags` were needed (build and runtime work
  without `nodejs_compat`).
- **Types:** `worker-configuration.d.ts` (committed, ~630 KB, generated by `npm run cf-typegen`)
  declares `Env { DB: D1Database }`, the workerd runtime types, and `cloudflare:workers`.
  `npm run cf-typegen:check` (part of `verify`) fails if it is stale. No DOM type conflicts
  (`astro check` clean).
- i18n: `locales ['he','en']`, `defaultLocale 'he'`, `prefixDefaultLocale: true`,
  `redirectToDefaultLocale: false` (root handled by the `redirects` entry).
- TypeScript: `astro/tsconfigs/strict` + `noUncheckedIndexedAccess`, `jsx: react-jsx`, alias
  `@/*` → `src/*`. No `baseUrl` (deprecated in TS 6).
- Line endings forced to LF (`.gitattributes`, `.editorconfig`) so Prettier passes on Windows.

### Planned services (not implemented)

R2 (ORPA-004), Better Auth (ORPA-003, compatibility with Workers + D1 to be verified), Tiptap
(ORPA-004/006), email delivery provider (ORPA-007), translation API (ORPA-004).

## Current Development State

- **Current task:** ORPA-002 — Cloudflare Runtime & Database Foundation.
- **Status:** **Completed** — all acceptance criteria verified on 2026-11-26 (see Verification
  & Quality and `docs/TASKS.md`). Awaiting owner review. ORPA-003 not started.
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
- **Functional:** `npm run dev` and `npm run preview` on workerd with local D1; build; all
  quality commands; local DB scripts.
- **Not implemented (by design):** document create/edit/publish APIs, auth, admin, R2, remote
  Cloudflare resources, deployment.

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
│   └── DATABASE.md              # D1 schema, conventions, lifecycle, local DB commands
├── astro.config.ts              # site, i18n, URLs, Cloudflare adapter, redirects, integrations
├── wrangler.jsonc               # Worker config: name, compat date, D1 binding DB (local only)
├── worker-configuration.d.ts    # generated by `npm run cf-typegen` (do not edit)
├── migrations/
│   └── 0001_initial_schema.sql  # schema v1 (append-only migrations)
├── db/
│   ├── seed/development.sql     # development-only fake dataset
│   └── queries/                 # inspect.sql, verify.sql (used by npm db:* scripts)
├── scripts/db-reset-local.mjs   # recreate the local D1 database (migrations + seed)
├── tsconfig.json / eslint.config.js / .prettierrc.json / .prettierignore
├── vitest.config.ts             # unit + component tests (Astro Vite config, adapter skipped)
├── vitest.db.config.ts          # D1 integration tests (wrangler + Miniflare, temp databases)
├── vitest.build.config.ts       # build-output tests (reads dist/)
├── vitest.runtime.config.ts     # runtime tests against `astro preview` (workerd)
├── .env.example / .dev.vars.example   # variable names only (none needed yet)
├── .gitignore / .gitattributes / .editorconfig / .node-version
├── public/favicon.svg
├── src/
│   ├── i18n/                    # config.ts (locales — single source), ui.ts, utils.ts
│   ├── integrations/trailing-slash-redirects.ts   # build-time _redirects rules
│   ├── layouts/BaseLayout.astro
│   ├── components/ui/           # SiteHeader, LanguageSwitcher, SiteFooter
│   ├── components/react/        # ReactIslandDemo.tsx (placeholder; remove in ORPA-005)
│   ├── pages/
│   │   ├── [locale]/index.astro, [locale]/about.astro   # prerendered
│   │   └── api/health.ts        # GET /api/health (on-demand, Worker + D1)
│   ├── server/                  # server-only (see src/server/README.md)
│   │   ├── db/client.ts, query.ts, json.ts, schema.ts, documents.ts
│   │   └── health.ts
│   └── styles/global.css
└── tests/
    ├── unit/                    # i18n, db client/JSON helpers, health handler, redirect rules
    ├── components/              # BaseLayout (Container API), ReactIslandDemo
    ├── db/                      # helpers + migrations, constraints, revisions, translations, data-access
    ├── build/output.test.ts     # dist/client HTML, _redirects, dist/server/wrangler.json
    └── runtime/                 # global-setup (starts astro preview) + preview.test.ts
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

### URL behaviour by environment (verified 2026-11-26 unless noted)

| Request               | `astro dev`       | `astro preview` (workerd, same asset layer as production) | Production (Cloudflare)          |
| --------------------- | ----------------- | --------------------------------------------------------- | -------------------------------- |
| `/`                   | **301** → `/he` ¹ | **302** → `/he` (`_redirects`)                            | 302 expected (same `_redirects`) |
| `/he/`, `/en/about/`  | **404** ²         | **301** → slashless (query string kept)                   | 301 expected                     |
| `/he/a/b/c/d/` (deep) | 404               | 301 via Astro core in the Worker (no such page)           | expected same                    |
| `/he.html`            | 404               | 307 → `/he` (Cloudflare `html_handling`)                  | expected same                    |
| `/api/health/` GET    | 404               | 301 → `/api/health` (**Astro core**, not our rules)       | expected same                    |
| `/api/health/` POST   | —                 | **308** → `/api/health` (Astro core; keeps method/body)   | expected same                    |
| `/api/health` POST    | —                 | 404 (no POST handler; read-only endpoint)                 | expected same                    |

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

## Environment & Setup

- **Requirements:** Windows 10/11, Node.js 24 LTS (≥ 24.16), npm 11, Git. No external services,
  no Cloudflare account needed for local work.
- **Install:** `cd "C:\Users\nadav\Desktop\Orpa - website\ORPA"` then `npm ci`.
- **Local database:** `npm run db:reset:local` (migrations + development seed into
  `.wrangler/state/v3/d1/`, git-ignored). Details and all `db:*` commands: `docs/DATABASE.md`.
- **Run:** `npm run dev` → <http://localhost:4321> (workerd; `/api/health` uses local D1).
  `npm run build` then `npm run preview` for the production-like runtime.
- **Commands:** `npm run check`, `lint`, `format` / `format:check`, `test` (unit + component),
  `test:db`, `test:build` (after build), `test:runtime` (after build), `cf-typegen` /
  `cf-typegen:check`, `verify` (everything, in order).
- **Environment variables:** none required. Planned names: `.env.example` and
  `.dev.vars.example` (Worker variables/secrets go in git-ignored `.dev.vars`).
- **Windows notes:** quote the path (it contains spaces); if PowerShell blocks `npm.ps1`, use
  `npm.cmd`. Telemetry: Astro (`npx astro telemetry disable`), wrangler
  (`WRANGLER_SEND_METRICS=false` or `npx wrangler telemetry disable`).
- **Recovery:** README → Recovery; local DB: `npm run db:reset:local`.

### Assets outside the repository (left untouched)

- `C:\Users\nadav\Desktop\Orpa - website\logo.avif` — logo (future branding, ORPA-005)
- `C:\Users\nadav\Desktop\Orpa - website\profileImage.avif` — profile photo (future, ORPA-005)

## Verification & Quality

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

- **ORPA-002** (this task): see "Implemented in ORPA-002" above; ORPA-001's
  `src/pages/index.astro` and `src/pages/api/.gitkeep` removed; build output moved to
  `dist/client` + `dist/server`; `verify` extended.
- **Commits:** local `main` only, no remote, nothing pushed. ORPA-001: `bd410d0`
  (`chore: ORPA-001 project foundation`). ORPA-002: one commit,
  `feat: ORPA-002 cloudflare and database foundation` (run `git log --oneline` for its hash) —
  also contains the ORPA-001 acceptance notes.

## Open Issues & Blockers

- **Blockers:** none.
- **Decisions requiring owner input:**
  - Confirm URL policy (no trailing slash) against the current Wix URL list during ORPA-007.
  - Optional: API trailing slashes are normalized by Astro core (GET 301, other methods 308).
    If API slash variants should instead return 404, that needs custom handling (ORPA-003+).
- **Resolved by the owner on 2026-11-26:** ORPA-001 accepted; ORPA-002 approved (local-only);
  root `/` → 302 `/he`; canonical URLs without trailing slash, slash variants → 301; the three
  ORPA-002 plan adjustments.
- **Concerns / notes for later tasks:**
  - Actor columns have no foreign keys. Adding them after Better Auth exists requires SQLite
    table rebuilds (`ALTER TABLE` cannot add a foreign key) — decide in ORPA-003 whether actor IDs
    stay soft references (recommended: keep them, audit trail must survive user deletion).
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

- **Immediate next action:** owner reviews ORPA-002.
- **Remaining work in ORPA-002:** none.
- **Next planned task:** ORPA-003 — Authentication & Authorization (**only after explicit
  approval**). Before implementing: verify Better Auth's current version supports Cloudflare
  Workers + D1 (Kysely D1 dialect or Drizzle adapter) and TOTP 2FA; check whether it needs the
  `nodejs_compat` compatibility flag; let its own migrations live in `migrations/` as new
  numbered files; decide whether `archived_by`/`created_by`/`actor_id` reference users (see
  concerns); plan secrets (`BETTER_AUTH_SECRET`) in `.dev.vars` only.

## Instructions for the Next Agent

1. Read `AGENTS.md`, this file, `docs/TASKS.md`, and `docs/DATABASE.md`. Run `git status` and
   `git log --oneline`.
2. Run `npm ci` then `npm run verify`; it must exit 0 before you change anything. If it does not,
   record the failure here first. (`verify` starts and stops `astro preview` itself.)
3. Do not start ORPA-003 (or any task) without explicit owner instruction.
4. **Do not change:** the locale list location (`src/i18n/config.ts`), the URL shape
   (`trailingSlash: 'never'` + `build.format: 'file'`), the redirect policy (302 root, 301
   locale-scoped slash rules, none for `/api`), TypeScript 6.0.x pin, the exact wrangler pin
   (see stack), LF line endings, the brand names, the accessibility baseline, or the commit
   convention (no `Co-Authored-By`).
5. Never create `src/fetch.ts`; never put non-route `.md` files under `src/pages/`.
6. D1: every command `--local`; never edit an applied migration; no remote resources or deploys
   without owner approval. Run `npm run cf-typegen` after changing `wrangler.jsonc`.
