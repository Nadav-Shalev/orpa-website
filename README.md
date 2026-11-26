# Orpa Dolev — Website & CMS

Bilingual (Hebrew RTL / English LTR) law-firm website with a custom CMS, planned for
`orpadolev.com`. Built with Astro, TypeScript, React, and Tailwind CSS; the backend will run on
Cloudflare Workers (D1, R2) in later tasks.

**Current stage:** ORPA-001 — Project Foundation (placeholder pages only). Nothing is deployed.

| Read this                            | For                                                     |
| ------------------------------------ | ------------------------------------------------------- |
| [`AGENTS.md`](AGENTS.md)             | Rules for every coding agent / contributor              |
| [`docs/HANDOFF.md`](docs/HANDOFF.md) | Current state, architecture, decisions, how to continue |
| [`docs/TASKS.md`](docs/TASKS.md)     | Roadmap and task checklists                             |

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
external services are needed for local development (see `.env.example`).

## Run locally

```powershell
npm run dev
```

Open <http://localhost:4321>. The root redirects to the Hebrew site.

| URL         | Page                      |
| ----------- | ------------------------- |
| `/`         | Redirect to `/he` + links |
| `/he`       | Hebrew home (RTL)         |
| `/he/about` | Hebrew placeholder page   |
| `/en`       | English home (LTR)        |
| `/en/about` | English placeholder page  |

URLs have no trailing slash; `/he/` returns 404 by design.

## Commands

| Command              | What it does                                                         |
| -------------------- | -------------------------------------------------------------------- |
| `npm run dev`        | Development server with hot reload (port 4321)                       |
| `npm run build`      | Production build into `dist/`                                        |
| `npm run preview`    | Serve the production build locally                                   |
| `npm run check`      | TypeScript + Astro diagnostics (`astro check`)                       |
| `npm run lint`       | ESLint (`npm run lint:fix` to auto-fix)                              |
| `npm run format`     | Format all files with Prettier (`format:check` only checks)          |
| `npm test`           | Unit + component tests (Vitest)                                      |
| `npm run test:watch` | Tests in watch mode                                                  |
| `npm run test:build` | Checks the generated HTML in `dist/` (run after `build`)             |
| `npm run verify`     | Everything above in order — must pass before any work is called done |

## Troubleshooting

- **"running scripts is disabled on this system" (npm.ps1):** run `npm.cmd run dev` instead of
  `npm run dev`, or allow local scripts once with
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- **"Node.js vX is not supported" / engine errors:** upgrade to Node 24 LTS (see above).
- **Port 4321 already in use:** `npm run dev -- --port 4322`.
- **`format:check` fails on every file:** line endings were converted to CRLF. The repo's
  `.gitattributes` enforces LF; run `npm run format` and avoid editors that force CRLF.
- **Astro telemetry:** Astro sends anonymous usage data by default. To opt out on this machine:
  `npx astro telemetry disable`.

## Recovery

```powershell
# Broken or inconsistent dependencies
Remove-Item -Recurse -Force node_modules
npm ci

# Stale build or generated types
Remove-Item -Recurse -Force dist, .astro -ErrorAction SilentlyContinue
npm run build

# Discard uncommitted changes to a file / see recent history
git restore <file>
git log --oneline -10
```

If work was interrupted, read `docs/HANDOFF.md` → "Instructions for the Next Agent" before
continuing.

## Not part of this stage

No database, authentication, CMS, Cloudflare resources, deployment, DNS changes, or Wix
connection exist yet. See `docs/TASKS.md` for the roadmap.
