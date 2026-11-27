# AGENTS.md — Instructions for Every Coding Agent

This repository is the bilingual (Hebrew/English) law-firm website and custom CMS for
**Orpa Dolev** (`orpadolev.com`). It is developed incrementally by multiple AI coding agents
across separate sessions. **Conversation history is never the source of truth — this repository
is.** Read this file completely before doing anything.

---

## 1. Before you start any task

1. Read, in this order:
   1. `AGENTS.md` (this file)
   2. `docs/HANDOFF.md` — current project state, decisions, and where to resume
   3. `docs/TASKS.md` — master checklist and acceptance criteria
   4. `docs/DATABASE.md` — before any work that touches the database
   5. `docs/FRONTEND_GUIDELINES.md` — **before any frontend work** (pages, layouts, components,
      React islands, styles, browser-facing behaviour)
2. Inspect the repository and run `git status` / `git log --oneline -10`.
3. Compare the documented status with the actual code. If they disagree, **trust the code**,
   then fix the documentation before continuing (and say so in `docs/HANDOFF.md`).
4. Identify the assigned task. Work only on that task.

## 2. Rules while working

- **Inspect before changing.** Read the existing implementation before modifying it.
- **Respect established decisions.** Architectural and product decisions are recorded in
  `docs/HANDOFF.md` ("Architecture & Codebase" → decisions). Do not reverse one without explicit
  user approval; if you believe one is wrong, record the concern under "Open Issues & Blockers".
- **Stay in scope.** Do only the assigned task. Roadmap IDs in `docs/TASKS.md` (ORPA-002 …
  ORPA-008) are planning identifiers, **not** authorization to implement them.
- **Small, testable, documented changes.** Prefer several small verified steps over one large one.
- **No unnecessary dependencies.** Every new package must be justified in `docs/HANDOFF.md`
  (what it is for, why existing tools are insufficient). Prefer platform/built-in features.
- **Never expose or commit secrets.** No real credentials, tokens, API keys, or passwords in code,
  docs, tests, or commit messages. Only variable _names_ go in `.env.example` and docs.
  Local secrets live in `.env` / `.dev.vars` (both git-ignored).
- **No external side effects without explicit user approval:** do not push to GitHub, deploy,
  create Cloudflare resources, modify DNS, or connect to Wix.
- **Keep documentation current during the work, not only at the end:**
  - tick items in `docs/TASKS.md` as they are _verified_;
  - update `docs/HANDOFF.md` after every meaningful milestone.
- **Record actual results.** Write down the exact commands you ran and their real outcomes.
  Never write "tests pass" unless you ran them and they passed.
- **Document blockers, partial work, and unresolved issues immediately** in `docs/HANDOFF.md`.
- **Never mark a task or checklist item complete** (`[x]`) unless its acceptance criteria were
  verified. Writing code is not completion.
- **Leave the project recoverable.** At any moment the repo plus docs must let another agent
  continue. Avoid long stretches of undocumented, half-finished changes.

## 3. Definition of done (for any change)

Run the full gate and make sure it passes:

```powershell
npm run verify
```

`verify` = `format:check` → `lint` → `cf-typegen:check` (Worker types up to date) → `check`
(astro check / TypeScript) → `test` (unit + component) → `test:db` (D1 integration, temporary
local databases) → `build` → `test:build` (generated output) → `test:runtime` (starts and stops
`astro preview` on workerd). If you cannot get it green, record exactly which step fails and why
in `docs/HANDOFF.md`.

## 4. If you may run out of context/tokens or must stop

1. Stop starting new work.
2. Keep completed changes; do not leave files half-edited if avoidable.
3. Update `docs/HANDOFF.md` with the precise stopping point (file, function, step).
4. Update `docs/TASKS.md` with completed vs. incomplete items.
5. Record failed commands, partial changes, and unresolved errors verbatim.
6. Write the exact next action another agent should take.

If a previous session ended abruptly, reconcile the docs against the repository before continuing.

**Documentation must never claim that work was completed, tested, committed, or deployed unless it
actually was.**

---

## 5. Project-specific technical rules

### Toolchain constraints (verified 2026-11-26)

- **Node.js ≥ 24.16** (Node 24 LTS recommended; `.node-version` = `24`). Astro 7 requires
  ≥ 22.23.4 and `eslint-plugin-astro` 3.x requires ^22.22.3 / ^24.16 / ≥ 26.3.
- **TypeScript stays on 6.0.x.** TypeScript 7 is not yet supported by `@astrojs/check`
  (peer `^5 || ^6`) or `typescript-eslint` (peer `<6.1.0`). Do not upgrade until both support it.
- **ESLint 10** (required by `eslint-plugin-astro` 3.x). `eslint-plugin-jsx-a11y` does not yet
  support ESLint 10 — see accessibility notes in `docs/HANDOFF.md`.
- **Astro 7 specifics:** Vite 8; the Rust compiler is strict (unclosed tags / invalid nesting are
  errors); **`src/fetch.ts` is a reserved filename** (Astro advanced routing) — never create it for
  anything else; `compressHTML` defaults to `'jsx'`.
- Do not put `.md`/`.mdx` files in `src/pages/` unless they are meant to be routes.
- **Cloudflare (verified 2026-11-26):** `@astrojs/cloudflare` 14.x runs `astro dev` and
  `astro preview` on workerd. **`wrangler` is pinned exactly** to the version that the adapter's
  `@cloudflare/vite-plugin` pins (currently 4.163.0) so the CLI and the runtime share one local
  D1 engine — move them together. `Astro.locals.runtime` does not exist; read bindings with
  `import { env } from 'cloudflare:workers'`. The adapter is skipped when Vitest loads
  `astro.config.ts` (see `docs/HANDOFF.md`, decision 11).

### Cloudflare & database rules (from ORPA-002)

- **Local only.** Every D1/wrangler command uses `--local`. Never run `--remote`,
  `wrangler deploy`, `wrangler d1 create`, `wrangler secret put`, or anything that creates or
  changes Cloudflare resources without explicit owner approval. Never put a real `database_id`,
  account ID, or token in the repository.
- **Migrations are append-only** (`migrations/000N_*.sql`). Never edit a migration that has been
  applied anywhere; add a new one. No destructive migrations (dropping tables/columns, data-losing
  rebuilds) without owner approval. Read `docs/DATABASE.md` → "Writing a new migration".
- Keep `src/server/db/schema.ts`, `docs/DATABASE.md`, and the SQL `CHECK` value lists in sync;
  SQL locale values must match `src/i18n/config.ts` (tests enforce both).
- **Always parameterized SQL** (`src/server/db/query.ts`); never interpolate values.
- Only thin route files (`src/pages/api/**/*.ts`), `src/middleware.ts`, and the on-demand public
  CMS page `src/pages/[locale]/[...slug].astro` import `cloudflare:workers`; server functions take
  `env: unknown` or `D1Database` so they stay testable in Node.
- After changing `wrangler.jsonc` (bindings, compatibility date), run `npm run cf-typegen` and
  commit `worker-configuration.d.ts` (never edit it by hand).
- Pages stay prerendered unless they truly need request-time data (`export const prerender =
false` only where required). **CMS-backed public pages** render on demand through
  `src/pages/[locale]/[...slug].astro` (owner-approved C1 hybrid, ORPA-004) with
  `Cache-Control: no-store`; the paths of prerendered pages are reserved for CMS routes in
  `src/lib/content/routes.ts` (a build-output test keeps the list exact). No edge HTML caching or
  purging without a new owner decision.
- **URL policy:** `/` → 302 `/he`; canonical URLs have no trailing slash; trailing-slash public
  page URLs → 301 via the locale-scoped rules in `src/integrations/trailing-slash-redirects.ts`.
  Never add generic/blanket redirect rules that would match `/api/*`.
- Development data only in `db/seed/development.sql` (fake, `dev-` IDs). No real client data or
  Wix content in the repository.

### Authentication & authorization rules (from ORPA-003)

- Better Auth is pinned **exactly** (`better-auth` 1.7.26); its tables are mapped in
  `src/server/auth/schema.ts`. Upgrading it requires the schema drift test
  (`tests/db/auth-schema.test.ts`) to pass and, if columns change, a new migration.
- The browser reaches Better Auth **only** through `src/server/auth/handler.ts` (allowlist, origin
  check, exact JSON keys, rate limits, minimal responses). Never expose `auth.handler` directly;
  never add an endpoint to the allowlist without tests for it.
- **Deny by default:** every on-demand route goes through `src/middleware.ts`. New public routes
  are added to `src/server/auth/access.ts` deliberately; admin API routes also call
  `authorize(locals.auth, '<permission>')`. Roles and permissions come from the database, never
  from the request. New permissions are added to `src/server/auth/roles.ts`.
- Two-factor authentication stays **mandatory**; no trusted-device bypass; never weaken password
  hashing (owner instruction).
- Admin pages are **injected** (`src/integrations/admin-routes.ts` → `src/admin/pages/`), never
  placed in `src/pages/admin/` (Astro's i18n routing would answer 404).
- Accounts are created only with the local CLI `npm run auth:accounts:local` — never through an
  HTTP endpoint. Use fake `@example.test` accounts in tests; never commit real emails,
  passwords, TOTP secrets, recovery codes, or session tokens.
- Never log request bodies, passwords, codes, TOTP secrets, tokens, or `BETTER_AUTH_SECRET`.
- `src/server/auth/provisioning.ts` and `roles.ts` are loaded directly by Node: relative `.ts`
  imports only, no `@/` aliases, erasable TypeScript only.

### Content engine rules (from ORPA-004)

Specification: `docs/ORPA-004_PLAN.md`; behaviour: `docs/DATABASE.md` (autosave, checkpoints,
publication, translation review, categories).

- **Writes:** every content write is one `db.batch()` whose statements share one precondition
  (the compare-and-set condition); statements that would invalidate it run last; dependent
  statements (audit, `updated_at`, markers) are conditioned on the same precondition or on a new
  row's id. The primary statement's `meta.changes` decides the outcome — zero changes is never a
  success and never writes an audit event (owner clarification 3).
- **Invariants:** published revisions are immutable new rows copied server-side from the stored
  draft at the expected version; nothing publishes automatically; restoring creates a new draft
  version; unarchiving never republishes; a route can change only before the locale's first
  publication (`route_locked` afterwards, until redirect support exists); unpublish requires the
  expected published revision.
- **Public reads:** only `src/server/content/public.ts` serves visitors (published revision of a
  non-archived document). Never read `draft_json`, checkpoints, or approval data for the public.
- **Translations:** approval is bound to an exact draft version and a published source revision;
  public freshness comes only from the immutable provenance of the published revision. The stored
  status `ai_draft` means "review required" and never appears in API contracts.
- **Content JSON:** validated with `astro/zod` (`src/lib/content/schema.ts`), stored as canonical
  JSON. Additive changes keep `schemaVersion`; breaking changes bump `CONTENT_SCHEMA_VERSION` and
  add an upgrader in `src/lib/content/upgrade.ts` — never delete an upgrader (revisions are
  immutable).
- **API:** new content endpoints go into `contentRoutes` (`src/server/content/handler.ts`) with a
  permission, and into the matrix test in `tests/db/content-http.test.ts`.
- **Rendering:** content is rendered by Astro components in `src/components/content/` (auto-escaped;
  never `set:html`). Media references cannot be published until a media delivery solution exists
  (temporary ORPA-004 gate); the renderer never outputs unresolved media.

### Internationalization & RTL

- Locales are defined once in `src/i18n/config.ts` (`he` default, RTL; `en`, LTR) and imported by
  `astro.config.ts`. Do not duplicate the locale list elsewhere.
- Every UI string lives in `src/i18n/ui.ts`. Hebrew is the source dictionary; the English
  dictionary is type-checked for key parity — adding a key to one language requires the other.
- URLs: `/he/...` and `/en/...`, **no trailing slash** (`trailingSlash: 'never'`,
  `build.format: 'file'`).
- Layouts set `<html lang dir>` from the locale. Never hard-code `dir` or `lang` in pages.
- Use **logical** CSS / Tailwind utilities (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`,
  `text-start`, `text-end`, `border-s`, …). Avoid physical `left`/`right` (`ml-*`, `mr-*`,
  `text-left`, …) unless the design truly must not mirror.
- Brand names: Hebrew **"ערפה דולב"**, English **"Orpa Dolev"** (confirmed by the user).

### Accessibility (baseline, required from ORPA-001)

Semantic landmarks (`header`, `nav`, `main`, `footer`), correct `lang`/`dir`, a skip link,
visible keyboard focus, accessible names for every control, `aria-current` for the active nav
item, and `lang`/`hreflang` on language links. Do not regress these.

### Code organization

- `src/server/` — server-only code (DB, auth, email, secrets). Never import it from React
  components or client scripts (ESLint enforces this for `src/components/react/**`).
- `src/lib/` — code shared by server and browser (no server imports; ESLint-enforced), e.g. the
  auth contract and `src/lib/content/` (content model, validation, routes, API contract).
- `src/pages/api/` — on-demand API endpoints (`export const prerender = false`), run in the Worker.
- `src/integrations/` — build-time Astro integrations (Node only, never shipped to the Worker).
- `src/components/ui/` — reusable Astro UI; `src/components/content/` — renderers for published
  CMS content; `src/components/react/` — interactive React islands.
- `src/server/content/` — the content engine (API handler, drafts, revisions, publishing,
  translations, categories, public reads).
- `src/admin/pages/` — admin pages (on demand, injected); `src/components/react/admin/` — admin
  islands.
- `migrations/` — D1 schema migrations; `db/` — development seed and inspection queries;
  `scripts/` — local maintenance scripts (including the local account CLI).
- Tests: `tests/unit`, `tests/components` (`npm test`), `tests/db` (`test:db`), `tests/build`
  (`test:build`), `tests/runtime` (`test:runtime`).
- Path alias: `@/*` → `src/*`.

### Git conventions

- Branch: `main` (local only; no remote configured yet).
- Conventional commit messages (`feat:`, `fix:`, `chore:`, `docs:`, `test:` …).
- **Do not add `Co-Authored-By` or other AI-attribution trailers to commit messages** (owner's
  instruction).
- Commit only verified, working states. Never commit `.env`, `.dev.vars`, `dist/`, `.wrangler/`,
  or any local database file (`*.sqlite`).
- Do not push or deploy without explicit user approval.
