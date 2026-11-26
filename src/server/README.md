# src/server — server-only code

Reserved for code that must only ever run on the server (Cloudflare Workers):

- database access (Cloudflare D1) — ORPA-002
- authentication and authorization (Better Auth, pending verification) — ORPA-003
- media storage (Cloudflare R2), email delivery, translation API calls — later tasks

Rules:

- Never import anything from this folder into React components (`src/components/react/`) or
  client-side scripts. It may hold secrets and platform bindings.
- Read secrets from the runtime environment (Cloudflare bindings / `.dev.vars` locally), never
  from hard-coded values.
- API routes in `src/pages/api/` call into this folder. On-demand routes require the Cloudflare
  adapter, which is introduced in ORPA-002.

Empty in ORPA-001 by design.
