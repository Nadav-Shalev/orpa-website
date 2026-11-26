// Recreates the LOCAL development database from scratch: deletes the local D1 state, applies all
// migrations, then loads the development-only seed (db/seed/development.sql).
// Never touches a remote database: every wrangler call uses --local.
//
// Usage: npm run db:reset:local   (stop `npm run dev` / `npm run preview` first)
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const wranglerDir = resolve(root, '.wrangler');
const d1State = resolve(wranglerDir, 'state', 'v3', 'd1');
const wranglerBin = resolve(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

// Safety net: only ever delete inside this repository's .wrangler directory.
if (!d1State.startsWith(wranglerDir + sep)) {
  throw new Error(`Refusing to delete ${d1State}: not inside ${wranglerDir}`);
}

try {
  rmSync(d1State, { recursive: true, force: true });
} catch (error) {
  console.error(
    `Could not delete ${relative(root, d1State)} — is \`npm run dev\` or \`npm run preview\` still running?`,
  );
  throw error;
}
console.log(`Deleted local D1 state: ${relative(root, d1State)}`);

function wrangler(...args) {
  const result = spawnSync(process.execPath, [wranglerBin, ...args], {
    cwd: root,
    stdio: 'inherit',
    // CI=1 answers wrangler's "apply migrations?" prompt; the database is local and disposable.
    env: { ...process.env, CI: '1' },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

wrangler('d1', 'migrations', 'apply', 'DB', '--local');
wrangler('d1', 'execute', 'DB', '--local', '--file=db/seed/development.sql');
console.log('Local database reset: migrations applied and development seed loaded.');
