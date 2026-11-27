# FRONTEND_GUIDELINES.md — Frontend Engineering Standards

Standards for every change to pages, layouts, components, islands, styles, and browser-facing
behaviour in this repository (Astro 7 + React 19 islands + TypeScript 6 + Tailwind CSS 4 on
Cloudflare Workers). **Read this file before any frontend work** (required by `AGENTS.md`).

These rules apply to new and changed code. Do not refactor existing code only to apply them;
note gaps in `docs/HANDOFF.md` instead.

---

## 1. Before changing anything

- Inspect the existing code first: the page, its layout, the components it uses, `src/i18n/`, and
  the related tests. Reuse what exists (`BaseLayout`, `AdminLayout`, `src/components/ui/*`,
  `src/i18n/utils.ts` helpers) before writing something new.
- Check `package.json` before adding a dependency. A new package needs a written justification
  in `docs/HANDOFF.md` (what it is for, why the platform or existing code is not enough).
- Read the decisions in `docs/HANDOFF.md` (URL shape, locales, redirects, admin routing) and do
  not work around them.

## 2. Astro first, React only for interactivity

- **Static public content is Astro** (`.astro` components and pages). It renders to HTML at build
  time and ships no JavaScript.
- **React islands** (`src/components/react/`) only where the browser must react to the user
  (forms with live validation, multi-step flows, editors). Hydrate with the cheapest directive that
  works: `client:visible` or `client:idle` before `client:load`; `client:load` only for
  above-the-fold controls the user needs immediately (for example the admin login form).
- Pass data to islands as **props** (serializable values only). Islands never fetch data that the
  page could have rendered on the server.
- Minimize client-side JavaScript: no client-side routing, no global state libraries, no
  hydration of purely presentational markup.

## 3. Structure and responsibilities

- Keep each component and function focused on one responsibility. Split when a component mixes
  data loading, state machines, and presentation.
- Organize by feature where a feature spans several files (for example
  `src/components/react/admin/`), and keep generic building blocks in `src/components/ui/`.
- Prefer composition (slots, children, small props) over configuration-heavy components and
  premature abstractions. Three similar lines are better than a wrong abstraction.
- Path alias `@/*` → `src/*`. Never import `src/server/**` or `cloudflare:workers` from
  `src/components/react/**` (ESLint enforces it).

## 4. TypeScript

- Strict mode (`astro/tsconfigs/strict` + `noUncheckedIndexedAccess`) — no `any`, no
  non-null assertions to silence the compiler, no `@ts-ignore`.
- Type component props explicitly (`interface Props`). Model UI states as discriminated unions
  (`{ status: 'idle' } | { status: 'submitting' } | { status: 'error'; code: ... }`), not as
  several booleans that can contradict each other.
- Use `as const` value lists as the single source for unions (locales, roles, error codes).

## 5. State and effects

- Keep state local to the component that owns it; lift it only as far as needed.
- Derive values during render instead of storing derived copies in state.
- Avoid `useEffect` for anything that is not synchronization with an external system (event
  handlers handle user actions; render computes derived data).
- Never duplicate server state in browser storage. **Secrets, tokens, TOTP data, and recovery
  codes never go to `localStorage`, `sessionStorage`, IndexedDB, URLs, or non-HttpOnly cookies.**

## 6. Network requests and API contracts

- Every endpoint the browser calls has a **typed contract** (request and response types in one
  module next to the island, e.g. `src/components/react/admin/auth-api.ts`).
- **Validate external data at runtime** with small type guards before using it; treat anything
  unexpected as an error state, never as success.
- Handle **loading, error, empty, success** (and, where relevant, **autosave**) states explicitly
  and visibly. Every state must be reachable and tested.
- **Prevent duplicate submissions**: disable the submit control and ignore re-entry while a
  request is in flight.
- **Prevent stale responses**: abort superseded requests (`AbortController`) and ignore results
  that arrive after the component moved on.
- Show user-facing messages from `src/i18n/ui.ts`, mapped from stable error codes. Never render
  raw server error text.
- No redundant requests: do not re-fetch what the page already rendered; no polling without a
  documented reason.
- Autosave (contract: `src/lib/content/api.ts`, behaviour: `docs/DATABASE.md` → "Autosave and
  idempotency"): debounce 1–2 s; **one write in flight per locale**; show "saving / saved / failed"
  state; show "saved" only after a 200 whose `draftVersion` matches; after an unknown outcome
  (network error), retry the **identical** request (same `saveId`, `baseVersion`, content) before
  sending anything newer; retry only network errors / 5xx / 429 (honour `Retry-After`); never
  auto-retry 409 / 422 — show the conflict and let the user decide; never lose the user's input.

## 7. Security (browser side)

- Secrets and privileged operations stay **server-side** (`src/server/`). Client bundles contain no
  secrets, keys, or server-only modules (the build-output tests check `dist/client`).
- **Authentication and authorization are enforced on the server** (middleware + route checks in
  `src/server/auth/`). Hiding a button is never access control; never trust a role or permission
  sent by the browser.
- Session cookies are HttpOnly, `SameSite=Strict`, and `Secure` on https; client code never reads
  them. State-changing requests are same-origin non-GET requests (`POST`, `PUT`, `PATCH`) with
  `Content-Type: application/json`; the server checks `Origin` (CSRF). Do not add `?next=`/redirect parameters that the server
  follows blindly.
- Never use `dangerouslySetInnerHTML` / `set:html` with untrusted content. CMS content is
  rendered by the Astro components in `src/components/content/` (rich text from an allowlist,
  links re-checked, no media output until media delivery exists).
- Pages that show private data send `Cache-Control: no-store` (the admin middleware does this).

## 8. Accessibility (baseline from ORPA-001 — never regress)

- Semantic HTML first: landmarks (`header`, `nav`, `main`, `footer`), headings in order, real
  `<button>`/`<a>`/`<form>`/`<label>` elements.
- Every control has an accessible name; inputs have visible labels; errors are linked with
  `aria-describedby` and announced (`role="alert"` or `aria-live`); move focus deliberately
  between steps of a multi-step flow.
- Visible keyboard focus (global `:focus-visible` style), full keyboard operation, skip link,
  `aria-current` on the active navigation item, `lang`/`hreflang` on language links.
- Correct `autocomplete` values (`username`, `current-password`, `one-time-code`) and
  `inputmode` for numeric codes.
- Target: Israeli Standard IS 5568 / WCAG 2.x AA.

## 9. Bilingual layout: Hebrew RTL / English LTR

- Locales come only from `src/i18n/config.ts`; strings only from `src/i18n/ui.ts` (Hebrew is the
  source dictionary; English must have the same keys). Layouts set `<html lang dir>`; never
  hard-code `lang`/`dir` in pages.
- Use **logical** CSS and Tailwind utilities: `ms-*`/`me-*`, `ps-*`/`pe-*`, `start-*`/`end-*`,
  `text-start`/`text-end`, `border-s`/`border-e`. Avoid physical `left`/`right`, `ml-*`/`mr-*`,
  `text-left`/`text-right` unless the design must not mirror.
- Content that is inherently left-to-right inside Hebrew pages (email addresses, codes, URLs,
  numbers in code blocks) gets `dir="ltr"` on its own element.
- Directional icons (arrows, chevrons) must mirror in RTL.

## 10. Responsive design and motion

- Mobile first: design for a ~360 px viewport, then enhance with Tailwind breakpoints. No
  horizontal scrolling; touch targets at least 44 × 44 px.
- **Respect reduced motion**: animations and transitions only under `motion-safe:` (or a
  `prefers-reduced-motion: no-preference` media query); nothing essential depends on motion.

## 11. Testing

- Test **user-visible behaviour**, not implementation details: what is rendered, what the user can
  do, what happens on success **and on failure** (invalid input, 401/403/429, network errors,
  double clicks, interrupted flows).
- Suites: `tests/unit` (pure logic), `tests/components` (Astro Container API, React
  `renderToString`, and interactive islands under `// @vitest-environment happy-dom`),
  `tests/db` (D1), `tests/build` (generated output), `tests/runtime` (real HTTP against
  `astro preview` on workerd).
- **Browser testing**: check new or changed screens in a real browser at desktop (≥ 1280 px) and
  mobile (≈ 375 px) widths, in Hebrew (RTL) and, where available, English (LTR), with keyboard
  only. If no browser is available, list the manual checks in `docs/HANDOFF.md` — never claim
  they passed.
- Run the full gate before declaring anything done: `npm run verify`.
