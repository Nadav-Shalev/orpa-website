# TASKS.md — Master Development Checklist

Legend: `[ ]` incomplete · `[x]` verified complete (acceptance criteria actually checked) ·
Status values: **Not Started / In Progress / Blocked / Partial / Completed**.

> The task IDs below are planning identifiers. They are **not** authorization to implement a task.
> Each task starts only when the project owner explicitly assigns it.

| ID       | Title                            | Status      | Depends on     |
| -------- | -------------------------------- | ----------- | -------------- |
| ORPA-001 | Project Foundation               | Completed   | —              |
| ORPA-002 | Database Foundation              | Not Started | ORPA-001       |
| ORPA-003 | Authentication & Authorization   | Not Started | ORPA-002       |
| ORPA-004 | Content Management Engine        | Not Started | ORPA-002, 003  |
| ORPA-005 | Public Website                   | Not Started | ORPA-004       |
| ORPA-006 | Admin Dashboard & Inline Editing | Not Started | ORPA-003, 004  |
| ORPA-007 | Integrations & Wix Migration     | Not Started | ORPA-004, 005  |
| ORPA-008 | QA, Staging & Production Launch  | Not Started | ORPA-001 … 007 |

---

## ORPA-001 — Project Foundation

**Status:** Completed (2026-11-26)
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
- [x] React island placeholder — server render + island script verified; **in-browser click not
      verified** (no browser automation available; see Outstanding issues)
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

- React island hydration was not exercised in a real browser (only SSR output and the
  `<astro-island>` hydration script were verified). Manual check: open
  <http://localhost:4321/he>, click the button, the count should increase.
- Trailing-slash URLs (`/he/`) return 404 in dev and preview by design (`trailingSlash: 'never'`);
  confirm production behaviour on Cloudflare in ORPA-002/008.
- No accessibility linter (`eslint-plugin-jsx-a11y` lacks ESLint 10 support) — pending work.
- No custom 404 page yet (ORPA-005).

---

## ORPA-002 — Database Foundation

**Status:** Not Started · **Dependencies:** ORPA-001

- [ ] Add `@astrojs/cloudflare` adapter and `wrangler` (local-only first)
- [ ] `wrangler.jsonc` with D1 binding for local development
- [ ] Schema design (content, pages, revisions, users, media metadata) and migrations
- [ ] Data access layer in `src/server/`
- [ ] Local seed data

**Acceptance criteria (draft):** migrations apply locally; data layer unit-tested; no remote
resources created without approval. **Tests:** migration + data-layer tests.
**Verification results:** — **Outstanding issues:** ORM/query-builder choice to be decided.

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
