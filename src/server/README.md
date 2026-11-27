# src/server — server-only code

Code that must only ever run on the server (the Cloudflare Worker): database access, and later
authentication (ORPA-003), media storage, email, and translation calls.

Rules:

- Never import anything from this folder into React components (`src/components/react/`) or
  client-side scripts. ESLint enforces this for `src/components/react/**` (also for
  `cloudflare:workers`). Pass data to islands as props instead.
- Read bindings and secrets from the Worker environment — `import { env } from 'cloudflare:workers'`
  — **only in thin route files** (`src/pages/api/**/*.ts`) and `src/middleware.ts`, then pass
  `env` into functions here.
  Functions in this folder take `env: unknown` or a `D1Database` parameter so they can be tested in
  Node without the Workers runtime.
- Never hard-code secrets. Local values live in `.dev.vars` (git-ignored); see `.dev.vars.example`.
- Always bind SQL values to `?` placeholders (`src/server/db/query.ts`); never interpolate them.

Contents (ORPA-002):

| File              | Purpose                                                                      |
| ----------------- | ---------------------------------------------------------------------------- |
| `db/client.ts`    | `getDatabase(env)` — validates the `DB` binding (`DatabaseUnavailableError`) |
| `db/query.ts`     | `queryAll`, `queryFirst`, `run` — typed wrappers over prepared statements    |
| `db/json.ts`      | `toJson`, `parseJsonObject` for `*_json` columns (JSON objects only)         |
| `db/schema.ts`    | TypeScript mirror of the SQL value lists and row shapes                      |
| `db/documents.ts` | `findDocumentLocaleByRoute` — read-only example repository function          |
| `health.ts`       | `handleHealthCheck(env)` — used by `GET /api/health`                         |

Authentication (ORPA-003, `auth/`; architecture in `docs/HANDOFF.md` → Authentication):

| File                   | Purpose                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `auth/config.ts`       | `readAuthConfig(env)` — validates `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL` (fail closed)       |
| `auth/roles.ts`        | roles, permissions, `can()` (deny by default; no imports — Node-loadable)                      |
| `auth/schema.ts`       | Better Auth ↔ snake_case table/field mapping, value lists, row types                           |
| `auth/auth.ts`         | `getAuth(db, config)` — the Better Auth instance (all security options explicit)               |
| `auth/session.ts`      | `getAuthState` / `resolveAuthState` — anonymous, enrollment_required, forbidden, authenticated |
| `auth/access.ts`       | route classification, access decisions, `authorize()`, origin check, security headers          |
| `auth/guard.ts`        | `guardRequest` — used by `src/middleware.ts` for every on-demand route                         |
| `auth/handler.ts`      | `handleAuthRequest` — the allowlisting wrapper for `/api/auth/*`                               |
| `auth/limiter.ts`      | atomic D1 rate limiter with HMAC-keyed buckets                                                 |
| `auth/access-check.ts` | `GET /api/admin/access-check` handler (admin-only probe, no user data)                         |
| `auth/provisioning.ts` | create account / set password / reset 2FA (local CLI and tests; Node-loadable)                 |

Content engine (ORPA-004, `content/`; specification `docs/ORPA-004_PLAN.md`; shared types and
validation in `src/lib/content/`):

| File                      | Purpose                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `content/handler.ts`      | `handleContentRequest` — allowlisted route table (method, path, permission), write limit |
| `content/http.ts`         | JSON body reader (type, size, syntax), request-schema validation, result → response      |
| `content/result.ts`       | `Result` / `Failure` (stable error codes), `ContentContext` (db, actor, injected clock)  |
| `content/audit.ts`        | audit `INSERT … SELECT … WHERE <precondition>` for the same batch as the change          |
| `content/locales.ts`      | one query for locale state (draft, publication, route lock, review, freshness) + mapping |
| `content/documents.ts`    | create / list / read documents; create locales (incl. starting a translation)            |
| `content/drafts.ts`       | autosave: compare-and-set, idempotent replay, automatic checkpoints                      |
| `content/revisions.ts`    | checkpoints, retention, history, restore (`replaceDraft`)                                |
| `content/publishing.ts`   | publish, unpublish, archive, unarchive, route changes (everything public-facing)         |
| `content/translations.ts` | version-bound approval, detach, provider hook `applyTranslationDraft`                    |
| `content/categories.ts`   | category definitions (assignments live in article content)                               |
| `content/public.ts`       | the only reader for visitors: `getPublishedByRoute`, `listPublished`                     |

Schema and conventions: `docs/DATABASE.md`. New admin APIs must use `authorize()` with a
permission; content routes are added to `contentRoutes` (tested against the documented matrix).
