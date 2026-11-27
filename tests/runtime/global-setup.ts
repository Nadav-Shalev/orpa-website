import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { TestProject } from 'vitest/node';

export interface RuntimeAccount {
  email: string;
  password: string;
  role: 'admin' | 'editor';
}

declare module 'vitest' {
  export interface ProvidedContext {
    baseUrl: string;
    /** Fake accounts in the temporary database (random passwords, this run only). */
    accounts: Record<'admin' | 'editor' | 'interrupted' | 'content', RuntimeAccount>;
  }
}

const root = fileURLToPath(new URL('../..', import.meta.url));
const astroBin = join(root, 'node_modules', 'astro', 'bin', 'astro.mjs');
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const accountsCli = join(root, 'scripts', 'auth-accounts-local.mjs');
const previewVars = join(root, 'dist', 'server', '.dev.vars');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address
          ? resolve(address.port)
          : reject(new Error('No port')),
      );
    });
  });
}

/** Stops astro preview *and* its workerd children (on Windows, killing node alone orphans them). */
function stop(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    process.kill(-child.pid, 'SIGTERM');
  }
}

async function waitUntilReady(url: string, child: ChildProcess, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`astro preview exited (code ${child.exitCode})`);
    try {
      if ((await fetch(url, { redirect: 'manual' })).status === 200) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`astro preview did not answer ${url} within ${timeoutMs} ms`);
}

/**
 * A fresh local D1 database in the OS temp directory: all migrations plus fake accounts created
 * through the real account CLI (so the CLI is covered end to end). Never touches .wrangler/.
 */
function createDatabase(persistDir: string, env: NodeJS.ProcessEnv) {
  const childEnv = { ...env, CI: '1' };
  execFileSync(
    process.execPath,
    [wranglerBin, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persistDir],
    { cwd: root, env: childEnv, stdio: 'ignore' },
  );
  const account = (key: string, role: RuntimeAccount['role']): RuntimeAccount => {
    const email = `runtime-${key}@example.test`;
    const password = randomBytes(18).toString('base64url');
    const result = spawnSync(
      process.execPath,
      [
        accountsCli,
        'create',
        '--email',
        email,
        '--name',
        `Runtime ${key}`,
        '--role',
        role,
        '--password-stdin',
        '--persist-to',
        persistDir,
      ],
      { cwd: root, env: childEnv, input: `${password}\n`, encoding: 'utf8' },
    );
    if (result.status !== 0) throw new Error(`Account CLI failed: ${result.stderr}`);
    return { email, password, role };
  };
  return {
    admin: account('admin', 'admin'),
    editor: account('editor', 'editor'),
    interrupted: account('interrupted', 'admin'),
    // ORPA-004 content end-to-end tests (tests/runtime/content.test.ts).
    content: account('content', 'editor'),
  };
}

/**
 * Test-only Worker variables for `astro preview`, which reads dist/server/.dev.vars (written by
 * the build from the root .dev.vars). Any existing file is restored afterwards.
 */
function useTestVars(baseUrl: string): () => void {
  const original = existsSync(previewVars) ? readFileSync(previewVars) : null;
  writeFileSync(
    previewVars,
    `BETTER_AUTH_SECRET="${randomBytes(32).toString('base64url')}"\nBETTER_AUTH_URL="${baseUrl}"\n`,
  );
  return () => {
    if (original) writeFileSync(previewVars, original);
    else rmSync(previewVars, { force: true });
  };
}

export default async function setup(project: TestProject) {
  if (!existsSync(join(root, 'dist', 'server', 'wrangler.json'))) {
    throw new Error('dist/server/ is missing — run `npm run build` first');
  }

  // Drop Vitest's variables: astro.config.ts leaves the Cloudflare adapter out under Vitest.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('VITEST') && key !== 'TEST'),
  ) as NodeJS.ProcessEnv;
  if (env.NODE_ENV === 'test') delete env.NODE_ENV;
  Object.assign(env, { WRANGLER_SEND_METRICS: 'false', ASTRO_TELEMETRY_DISABLED: '1' });

  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const persistDir = mkdtempSync(join(tmpdir(), 'orpa-runtime-d1-'));
  const removeDatabase = () =>
    rmSync(persistDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

  let accounts: ReturnType<typeof createDatabase>;
  try {
    accounts = createDatabase(persistDir, env);
  } catch (error) {
    removeDatabase();
    throw error;
  }
  const restoreVars = useTestVars(baseUrl);

  const output: string[] = [];
  const child = spawn(
    process.execPath,
    [astroBin, 'preview', '--host', '127.0.0.1', '--port', String(port)],
    {
      cwd: root,
      // ORPA_D1_PERSIST_DIR points the adapter (persistState) at the temporary database.
      env: { ...env, ORPA_D1_PERSIST_DIR: persistDir },
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout?.on('data', (chunk: Buffer) => output.push(String(chunk)));
  child.stderr?.on('data', (chunk: Buffer) => output.push(String(chunk)));

  const teardown = () => {
    stop(child);
    restoreVars();
    removeDatabase();
  };

  try {
    await waitUntilReady(`${baseUrl}/he`, child, 90_000);
  } catch (error) {
    teardown();
    throw new Error(
      `${(error as Error).message}\n--- astro preview output ---\n${output.join('')}`,
      { cause: error },
    );
  }

  project.provide('baseUrl', baseUrl);
  project.provide('accounts', accounts);
  return teardown;
}
