# Orpa Dolev — Website & CMS

Bilingual (Hebrew RTL / English LTR) law-firm website with a custom CMS, planned for
`orpadolev.com`. Built with Astro, TypeScript, React, and Tailwind CSS, running on Cloudflare
Workers with a Cloudflare D1 database (R2 media storage comes later).

**Current stage:** ORPA-004 (content management engine) is **implemented and automatically
verified, awaiting owner acceptance**, on top of ORPA-003 (admin sign-in with mandatory two-factor
authentication, owner-accepted) and the Cloudflare runtime with a **local** D1 database. The
content engine has a secure API (`/api/admin/content/*`) and published content appears on the site
immediately; there is no admin editor UI yet (ORPA-006). Not production-ready (see
`docs/HANDOFF.md` → Open Issues). Nothing is deployed and no Cloudflare account is needed.

| Read this                                                    | For                                                     |
| ------------------------------------------------------------ | ------------------------------------------------------- |
| [`AGENTS.md`](AGENTS.md)                                     | Rules for every coding agent / contributor              |
| [`docs/HANDOFF.md`](docs/HANDOFF.md)                         | Current state, architecture, decisions, how to continue |
| [`docs/TASKS.md`](docs/TASKS.md)                             | Roadmap and task checklists                             |
| [`docs/DATABASE.md`](docs/DATABASE.md)                       | Database schema, local database commands, migrations    |
| [`docs/FRONTEND_GUIDELINES.md`](docs/FRONTEND_GUIDELINES.md) | Frontend engineering standards                          |
| [`docs/ORPA-004_PLAN.md`](docs/ORPA-004_PLAN.md)             | Approved content engine specification                   |

---

## Requirements (Windows)

- Windows 10/11 with PowerShell
- **Node.js 24 LTS** (≥ 24.16; see `.node-version`) — includes npm 11
- Git
- Recommended: VS Code with the extensions suggested in `.vscode/extensions.json`

Install or upgrade Node.js 24 with winget (an administrator prompt will appear):

```powershell
winget install --id OpenJS.NodeJS.24 --exact
node --version   # must print v24.16.0 or newer
```

Alternatively download the Node.js 24 LTS installer from <https://nodejs.org>.

## First-time setup

The project path contains spaces, so always quote it:

```powershell
cd "C:\Users\nadav\Desktop\Orpa - website\ORPA"
npm ci
```

`npm ci` installs the exact versions from `package-lock.json`. No environment variables or
external services are needed for local development (see `.env.example` and
`.dev.vars.example`).

Create the local database (a file under `.wrangler/`, never committed) with fake development
data:

```powershell
npm run db:reset:local
```

## Run locally

```powershell
npm run dev
```

Open <http://localhost:4321>. The dev server runs the real Cloudflare Workers runtime (workerd)
with the local database.

| URL                       | Page                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------- |
| `/`                       | Redirects to `/he` (HTTP 302)                                                           |
| `/he`                     | Hebrew home (RTL)                                                                       |
| `/he/about`               | Hebrew placeholder page                                                                 |
| `/en`                     | English home (LTR)                                                                      |
| `/en/about`               | English placeholder page                                                                |
| `/api/health`             | `{"status":"ok","database":"ok"}` — database check                                      |
| `/admin`                  | Admin area — sign-in with two-factor authentication (see below)                         |
| `/he/articles/…`, `/en/…` | Published CMS content, rendered on demand from the local database (404 until published) |

URLs have no trailing slash. In `npm run preview` (and production) `/he/` redirects permanently
(301) to `/he`; `npm run dev` answers such URLs with 404 and `/` with 301 instead of 302 — both are
known dev-only differences (see `docs/HANDOFF.md` → URL behaviour by environment).

## Commands

| Command                            | What it does                                                         |
| ---------------------------------- | -------------------------------------------------------------------- |
| `npm run dev`                      | Development server with hot reload (port 4321, Workers runtime)      |
| `npm run build`                    | Production build into `dist/client` (pages) + `dist/server` (Worker) |
| `npm run preview`                  | Serve the production build locally on the Workers runtime            |
| `npm run check`                    | TypeScript + Astro diagnostics (`astro check`)                       |
| `npm run lint`                     | ESLint (`npm run lint:fix` to auto-fix)                              |
| `npm run format`                   | Format all files with Prettier (`format:check` only checks)          |
| `npm test`                         | Unit + component tests (Vitest)                                      |
| `npm run test:watch`               | Tests in watch mode                                                  |
| `npm run test:db`                  | Database tests (each uses a fresh temporary local database)          |
| `npm run test:build`               | Checks the generated output in `dist/` (run after `build`)           |
| `npm run test:runtime`             | Starts `preview` and checks real HTTP responses (run after `build`)  |
| `npm run cf-typegen`               | Regenerate Worker types after changing `wrangler.jsonc`              |
| `npm run verify`                   | Everything above in order — must pass before any work is called done |
| `npm run auth:accounts:local -- …` | Create admin accounts / set a password / reset 2FA (local only)      |

## Admin sign-in (local)

The admin area (`/admin`) needs two local settings and an account:

1. Copy `.dev.vars.example` to `.dev.vars` (never committed) and set `BETTER_AUTH_SECRET` to a
   random value — generate one with
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.
   Keep `BETTER_AUTH_URL=http://localhost:4321` (the address you open in the browser).
2. Stop the dev server, then create an account (you are asked for the password twice; it is not
   shown while typing; at least 12 characters):

   ```powershell
   npm run auth:accounts:local -- create --email you@example.com --name "Your Name" --role admin
   ```

   Roles: `admin` (administrator) or `editor` (editor/publisher).

3. `npm run dev`, open <http://localhost:4321/admin/login>, sign in, and set up an authenticator
   app (Google Authenticator, Microsoft Authenticator, 1Password, …) by scanning the QR code.
   **Save the recovery codes** shown during setup — each one allows a single sign-in without the
   app.

Lost the authenticator and all recovery codes, or forgot the password (local only):
`npm run auth:accounts:local -- reset-two-factor --email <email>` /
`npm run auth:accounts:local -- set-password --email <email>`. Details:
[`docs/HANDOFF.md`](docs/HANDOFF.md) → Authentication.

Local database commands (`db:reset:local`, `db:migrate:local`, `db:inspect:local`,
`db:verify:local`, `db:query:local`, …) are listed in [`docs/DATABASE.md`](docs/DATABASE.md). They
all work on the local database only.

## Troubleshooting

- **"running scripts is disabled on this system" (npm.ps1):** run `npm.cmd run dev` instead of
  `npm run dev`, or allow local scripts once with
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- **"Node.js vX is not supported" / engine errors:** upgrade to Node 24 LTS (see above).
- **Port 4321 already in use:** `npm run dev -- --port 4322`.
- **`format:check` fails on every file:** line endings were converted to CRLF. The repo's
  `.gitattributes` enforces LF; run `npm run format` and avoid editors that force CRLF.
- **Telemetry:** Astro and wrangler send anonymous usage data by default. To opt out on this
  machine: `npx astro telemetry disable` and `npx wrangler telemetry disable`.
- **`db:reset:local` cannot delete the database / "resource busy":** stop `npm run dev` and
  `npm run preview` first.
- **A dev or preview server keeps running after you close it** (port still in use): find the
  `node` process and stop it together with its `workerd` children:
  `taskkill /PID <pid> /T /F`.

## Recovery

```powershell
# Broken or inconsistent dependencies
Remove-Item -Recurse -Force node_modules
npm ci

# Stale build or generated types
Remove-Item -Recurse -Force dist, .astro -ErrorAction SilentlyContinue
npm run build

# Broken or outdated local database (fake data only — safe to recreate; also deletes local
# admin accounts, which you then create again with `npm run auth:accounts:local`)
npm run db:reset:local

# Discard uncommitted changes to a file / see recent history
git restore <file>
git log --oneline -10
```

If work was interrupted, read `docs/HANDOFF.md` → "Instructions for the Next Agent" before
continuing.

## Not part of this stage

No admin dashboard or content editor UI (content is managed through the API for now), no media
uploads or image delivery, no Cloudflare account resources, deployment, DNS changes, or Wix
connection. The database exists only locally. See `docs/TASKS.md` for the roadmap and
`docs/ORPA-004_PLAN.md` for the content engine.
