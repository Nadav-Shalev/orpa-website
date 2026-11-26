# HANDOFF.md — Project State & Continuity

> Main source of truth for the current project state. **Last updated: 2026-11-26**, at the end of
> ORPA-001. If anything here disagrees with the repository, trust the repository and fix this file.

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

### Installed (exact versions from `package-lock.json`, installed 2026-11-26)

| Package                         | Version | Role                                    |
| ------------------------------- | ------- | --------------------------------------- |
| Node.js (runtime, system)       | 24.22.3 | `.node-version` = `24`                  |
| npm                             | 11.6.2  | package manager                         |
| astro                           | 7.4.13  | framework (static output in ORPA-001)   |
| vite (via astro)                | 8.3.8   | bundler/dev server                      |
| @astrojs/react                  | 7.1.9   | React islands                           |
| react / react-dom               | 19.3.1  | interactive components                  |
| tailwindcss / @tailwindcss/vite | 4.3.5   | styling (Vite plugin, CSS-first config) |
| typescript                      | 6.0.3   | **pinned `~6.0.3`** — see constraints   |
| @astrojs/check                  | 0.9.12  | `astro check` diagnostics               |
| eslint                          | 10.15.0 | linting (flat config)                   |
| @eslint/js                      | 10.0.1  | base JS rules                           |
| typescript-eslint               | 8.73.0  | TS rules                                |
| eslint-plugin-astro             | 3.2.1   | `.astro` rules                          |
| eslint-plugin-react-hooks       | 7.1.1   | hooks rules for `.tsx`                  |
| globals                         | 17.14.0 | global variable sets for ESLint         |
| prettier                        | 3.10.1  | formatting                              |
| prettier-plugin-astro           | 1.1.2   | `.astro` formatting                     |
| prettier-plugin-tailwindcss     | 0.8.1   | class sorting (must be the last plugin) |
| vitest                          | 5.1.1   | tests                                   |
| @types/react / @types/react-dom | 19.3.0  | React types                             |
| @types/node                     | 24.19.2 | Node types for configs and build tests  |

Dependencies were installed with `npm install --before=2026-11-19` (7-day release cooldown, to
avoid freshly published versions). `npm audit`: 0 vulnerabilities. `npm ls` labels the optional
WASM fallbacks `@img/sharp-wasm32` and `@napi-rs/wasm-runtime` as "extraneous"; both are in the
lockfile as `optional: true` and are harmless.

### Important configuration decisions

- Static output (`output` default), `site: 'https://orpadolev.com'` (used only for absolute
  canonical/hreflang URLs).
- `trailingSlash: 'never'` + `build.format: 'file'` → `dist/he.html`, `dist/en/about.html`;
  URLs `/he`, `/en/about`. Rationale: matches the spec's `/he`, `/en` and Wix's slash-less URLs
  (simpler redirects in ORPA-007).
- i18n: `locales ['he','en']`, `defaultLocale 'he'`, `prefixDefaultLocale: true`,
  `redirectToDefaultLocale: false` (root handled by `src/pages/index.astro`).
- TypeScript: `astro/tsconfigs/strict` + `noUncheckedIndexedAccess`, `jsx: react-jsx`, alias
  `@/*` → `src/*`. No `baseUrl` (deprecated in TS 6).
- Line endings forced to LF (`.gitattributes`, `.editorconfig`) so Prettier passes on Windows.

### Planned services (not implemented)

Cloudflare Workers (`@astrojs/cloudflare` adapter + `wrangler`, ORPA-002), D1 (ORPA-002),
R2 (ORPA-004), Better Auth (ORPA-003, compatibility to be verified), Tiptap (ORPA-004/006),
email delivery provider (ORPA-007), translation API (ORPA-004).

## Current Development State

- **Current task:** ORPA-001 — Project Foundation.
- **Status:** **Completed** (all acceptance criteria verified on 2026-11-26; see Verification).
- **Implemented:** Astro 7 + TS + React + Tailwind scaffold; i18n config/dictionaries/helpers;
  `BaseLayout` with `lang`/`dir`, canonical + hreflang, skip link; accessible header nav,
  language switcher, footer; pages `/`, `/he`, `/en`, `/he/about`, `/en/about`; placeholder
  React island; ESLint, Prettier, `astro check`, Vitest (unit, component, build-output);
  README; agent docs; local git repo with one commit.
- **Currently being worked on:** nothing — ORPA-001 is finished; ORPA-002 awaits owner approval.
- **Functional:** local dev server, production build, preview server, all quality commands.
- **Incomplete / unverified:**
  - React island hydration not clicked in a real browser (SSR output + hydration script verified).
  - Production hosting behaviour (Cloudflare) of `trailingSlash: 'never'` not verified (nothing
    deployed, by design).

## Architecture & Codebase

### Folder structure

```text
ORPA/
├── AGENTS.md                 # rules for all coding agents (read first)
├── CLAUDE.md                 # imports AGENTS.md for Claude Code
├── README.md                 # human setup guide (Windows)
├── docs/
│   ├── HANDOFF.md            # this file — project state
│   └── TASKS.md              # roadmap + checklists
├── astro.config.ts           # site, i18n, trailing slash, React, Tailwind
├── tsconfig.json             # strict TS, @/* alias
├── eslint.config.js          # flat config
├── .prettierrc.json / .prettierignore
├── vitest.config.ts          # unit + component tests (Astro Vite config)
├── vitest.build.config.ts    # build-output tests (reads dist/)
├── .env.example              # no vars needed yet; planned names only
├── .gitignore / .gitattributes / .editorconfig / .node-version
├── .vscode/extensions.json
├── public/favicon.svg        # neutral placeholder
├── src/
│   ├── i18n/
│   │   ├── config.ts         # locales, defaultLocale, dir + label per locale (single source)
│   │   ├── ui.ts             # UI string dictionaries (he = source, en type-checked for parity)
│   │   └── utils.ts          # isLocale, getDir, getTranslator, normalizePath, localizePath, getAlternateLinks
│   ├── layouts/BaseLayout.astro
│   ├── components/
│   │   ├── ui/               # SiteHeader, LanguageSwitcher, SiteFooter (.astro)
│   │   └── react/            # ReactIslandDemo.tsx (placeholder; remove in ORPA-005)
│   ├── pages/
│   │   ├── index.astro       # `/` → meta refresh to /he + both language links
│   │   ├── [locale]/index.astro, [locale]/about.astro   # getStaticPaths over locales
│   │   └── api/.gitkeep      # future API routes (need the adapter)
│   ├── server/README.md      # server-only code area (empty)
│   └── styles/global.css     # Tailwind import + focus-visible baseline
└── tests/
    ├── unit/i18n.test.ts
    ├── components/BaseLayout.test.ts       # experimental Container API
    ├── components/ReactIslandDemo.test.tsx # react-dom/server
    └── build/output.test.ts                # reads dist/*.html
```

### Data flow (ORPA-001)

Build time only: `getStaticPaths` emits one page per locale → page passes `locale` and a
**locale-independent `path`** (e.g. `/about`) to `BaseLayout` → layout/components derive `lang`,
`dir`, translated strings (`getTranslator`), nav links and switcher links (`localizePath`), and
canonical/hreflang (`getAlternateLinks`). React islands receive already-translated strings as
props. No runtime data, no API, no database.

### Decisions and rationale

1. **Pages pass `path` explicitly instead of parsing `Astro.url`.** With `build.format: 'file'`
   Astro sets `Astro.url.pathname` to `…/about.html` during builds; an explicit path avoids that
   and will map cleanly to CMS slugs later.
2. **Dynamic `[locale]` routes** (not duplicated `he/` and `en/` folders): one template per page.
3. **Own pure i18n helpers** (testable without Astro virtual modules); Astro's i18n config is
   still set so `Astro.currentLocale` and future i18n features work.
4. **Root page = meta refresh + visible language links**, `noindex`. Static hosting cannot send
   a real redirect; replace with a server-side redirect (possibly Accept-Language aware) once on
   Workers — owner decision.
5. **Cloudflare adapter deferred to ORPA-002** (owner decision) to keep ORPA-001 dependency-light.
6. **TypeScript 6.0.x, ESLint 10, Node 24** — forced by tool compatibility (see constraints).
7. **Accessibility baseline from day one** (owner requirement): landmarks, skip link, focus
   ring, `aria-current`, labeled navs, `lang`/`hreflang` on language links, logical CSS for RTL.
8. **No web fonts yet** — system font stack (Segoe UI covers Hebrew on Windows). Typography is
   an ORPA-005 design decision.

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

## Environment & Setup

- **Requirements:** Windows 10/11, Node.js 24 LTS (≥ 24.16), npm 11, Git. No external services.
- **Install:** `cd "C:\Users\nadav\Desktop\Orpa - website\ORPA"` then `npm ci`.
- **Run:** `npm run dev` → <http://localhost:4321> (root redirects to `/he`).
- **Commands:** `npm run build`, `npm run preview`, `npm run check` (type check),
  `npm run lint`, `npm run format` / `format:check`, `npm test`, `npm run test:build`
  (after build), `npm run verify` (everything, in order).
- **Environment variables:** none required. Planned names (not yet used) are listed in
  `.env.example`: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `TRANSLATION_API_KEY`,
  `EMAIL_API_KEY`, `CONTACT_RECIPIENT_EMAIL`. Worker secrets will use `.dev.vars` (ORPA-002+).
- **Windows notes:** quote the path (it contains spaces); if PowerShell blocks `npm.ps1`, use
  `npm.cmd`. Astro telemetry is on by default (`npx astro telemetry disable` to opt out).
- **Recovery:** see README → Recovery (`npm ci`, delete `dist`/`.astro`, `git restore`).

### Assets outside the repository (left untouched)

- `C:\Users\nadav\Desktop\Orpa - website\logo.avif` — logo (future branding, ORPA-005)
- `C:\Users\nadav\Desktop\Orpa - website\profileImage.avif` — profile photo (future, ORPA-005)

## Verification & Quality

All run on 2026-11-26, Windows 11, Node 24.22.3.

| Command / check                    | Result                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| `npm run format:check`             | Pass                                                                                   |
| `npm run lint`                     | Pass (0 problems)                                                                      |
| `npm run check`                    | Pass — 20 files, 0 errors / 0 warnings / 0 hints                                       |
| `npm test`                         | Pass — 3 files, 29/29                                                                  |
| `npm run build`                    | Pass — 5 pages                                                                         |
| `npm run test:build`               | Pass — 12/12                                                                           |
| `npm run verify`                   | Pass — exit code 0                                                                     |
| Dev server (`npm run dev`, :4321)  | `/`, `/he`, `/en`, `/he/about`, `/en/about` → 200, correct `lang`/`dir`/switcher links |
| Preview (`npm run preview`, :4322) | Same 5 routes → 200, same checks pass                                                  |
| Trailing slash / unknown route     | `/he/`, `/en/about/`, `/does-not-exist` → 404 (dev and preview)                        |
| Secret scan                        | Clean                                                                                  |
| `npm audit` (during install)       | 0 vulnerabilities                                                                      |

- **Failed along the way:** first `npm run verify` failed at `format:check` (one unformatted
  file after a manual edit) → fixed with `prettier --write`; rerun passed.
- **Known bugs:** none.
- **Technical debt:** no a11y linter; placeholder content and `ReactIslandDemo` to remove;
  meta-refresh root redirect; no custom 404 page; React runtime (`client.*.js`, ~213 KB before
  compression) loads on pages with islands — keep islands rare on public pages.
- **Unverified assumptions:** in-browser hydration of the island; Cloudflare's handling of
  slash-less `file`-format output (expected to serve `/he` from `he.html`).

## Recent Changes

- ORPA-001 implemented from an empty directory (see folder structure above). Every file in the
  repository was created in this task.
- Machine change outside the repo: Node.js upgraded 22.18.0 → 24.22.3 (winget `OpenJS.NodeJS.24`).
- **Commit:** one local commit on `main`, subject `chore: ORPA-001 project foundation`
  (run `git log --oneline` for the hash). No remote configured; nothing pushed.

## Open Issues & Blockers

- **Blockers:** none.
- **Decisions requiring owner input:**
  - Approve starting ORPA-002 (Database Foundation), including installing the Cloudflare adapter
    and `wrangler` (local-only).
  - Root `/` behaviour once on Workers: always `/he`, or Accept-Language detection?
  - Confirm URL policy (no trailing slash) against the current Wix URL list during ORPA-007.
- **Pending technical work — accessibility:** add an a11y lint plugin once one supports
  ESLint 10 (or evaluate `eslint-plugin-jsx-a11y-x`); full IS 5568 / WCAG audit in ORPA-005/008.
- **Risks:** very new tool majors (Astro 7, Vite 8, ESLint 10, Vitest 5); experimental Container
  API; TS 7 migration later.

## Next Steps

- **Immediate next action:** owner reviews ORPA-001 (optionally opens <http://localhost:4321/he>
  and clicks the demo button to confirm hydration).
- **Remaining work in ORPA-001:** none.
- **Next planned task:** ORPA-002 — Database Foundation (**only after explicit approval**).
- **Dependencies to resolve first:** owner approval; decide ORM/query approach for D1; adding
  `@astrojs/cloudflare` will switch dev/build to the Workers runtime — re-run `npm run verify`.

## Instructions for the Next Agent

1. Read `AGENTS.md`, this file, and `docs/TASKS.md`. Run `git status` and `git log --oneline`.
2. Run `npm ci` then `npm run verify`; it must exit 0 before you change anything. If it does not,
   record the failure here first.
3. Do not start ORPA-002 (or any task) without explicit owner instruction.
4. **Do not change:** the locale list location (`src/i18n/config.ts`), the URL shape
   (`trailingSlash: 'never'` + `build.format: 'file'`), TypeScript 6.0.x pin, LF line endings,
   the brand names, the accessibility baseline, or the commit convention (no `Co-Authored-By`).
5. Never create `src/fetch.ts`; never put non-route `.md` files under `src/pages/`.
6. When adding the Cloudflare adapter (ORPA-002), keep `src/server/` server-only, add
   `.dev.vars.example` (names only), and update this file's stack table and decisions.
