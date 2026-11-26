# src/server — server-only code

Code that must only ever run on the server (the Cloudflare Worker): database access, and later
authentication (ORPA-003), media storage, email, and translation calls.

Rules:

- Never import anything from this folder into React components (`src/components/react/`) or
  client-side scripts. ESLint enforces this for `src/components/react/**` (also for
  `cloudflare:workers`). Pass data to islands as props instead.
- Read bindings and secrets from the Worker environment — `import { env } from 'cloudflare:workers'`
  — **only in the thin route file** (`src/pages/api/*.ts`), then pass `env` into functions here.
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

Schema and conventions: `docs/DATABASE.md`. No write, publish, or admin functions exist yet
(ORPA-004+).
