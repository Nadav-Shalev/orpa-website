// Manages admin accounts in the LOCAL D1 database (ORPA-003). There is deliberately no HTTP
// endpoint for creating accounts; this command line tool is the only way, and it only ever opens
// the local database (Miniflare via wrangler's getPlatformProxy, remote bindings disabled).
//
// Usage (stop `npm run dev` / `npm run preview` first — Windows locks open SQLite files):
//   npm run auth:accounts:local -- create --email <email> --name "<name>" --role admin|editor
//   npm run auth:accounts:local -- set-password --email <email>
//   npm run auth:accounts:local -- reset-two-factor --email <email>
//
// Passwords are typed at a hidden prompt (twice). Without an interactive terminal (for example
// Git Bash/mintty or automation), pass --password-stdin and pipe the password on standard input.
// The password is never accepted as an argument and never printed.
//
// Options: --persist-to <dir>  local state directory (default: .wrangler/state, the same database
//                              as `npm run dev`; tests pass a temporary directory)
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { getPlatformProxy } from 'wrangler';

import {
  createAccount,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  ProvisioningError,
  resetTwoFactor,
  setPassword,
} from '../src/server/auth/provisioning.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const commands = ['create', 'set-password', 'reset-two-factor'];

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string' },
      'password-stdin': { type: 'boolean', default: false },
      'persist-to': { type: 'string' },
    },
  });
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
const { values, positionals } = parsed;
const [command, ...extra] = positionals;
if (!commands.includes(command) || extra.length > 0) {
  fail(
    `Usage: auth-accounts-local <${commands.join('|')}> --email <email> [...] (see the file header)`,
  );
}
if (!values.email) fail('--email is required.');
if (command === 'create' && (!values.name || !values.role)) {
  fail('create needs --name and --role (admin or editor).');
}

/** Reads one line from standard input (for --password-stdin). */
async function readStdinLine() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const [line = ''] = Buffer.concat(chunks).toString('utf8').split(/\r?\n/);
  return line;
}

/** Reads a line at an interactive terminal without echoing it. */
function promptHidden(question) {
  return new Promise((resolvePrompt, rejectPrompt) => {
    const { stdin, stdout } = process;
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let input = '';
    const finish = (error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      stdout.write('\n');
      if (error) rejectPrompt(error);
      else resolvePrompt(input);
    };
    const onData = (data) => {
      for (const char of data) {
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u0003') return finish(new Error('Cancelled.'));
        if (char === '\u007f' || char === '\b') input = input.slice(0, -1);
        else input += char;
      }
    };
    stdin.on('data', onData);
  });
}

async function readPassword() {
  if (values['password-stdin']) return readStdinLine();
  if (!process.stdin.isTTY) {
    fail(
      'No interactive terminal: use --password-stdin and pipe the password (never pass it as an argument).',
    );
  }
  console.log(
    `Password: ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters (input is hidden).`,
  );
  const first = await promptHidden('Password: ');
  const second = await promptHidden('Repeat password: ');
  if (first !== second) fail('The passwords do not match.');
  return first;
}

const password = command === 'reset-two-factor' ? null : await readPassword();

const persistTo = resolve(root, values['persist-to'] ?? '.wrangler/state');
// wrangler's --persist-to adds a `v3` subdirectory; getPlatformProxy's persist path does not.
const proxy = await getPlatformProxy({
  configPath: resolve(root, 'wrangler.jsonc'),
  persist: { path: resolve(persistTo, 'v3') },
  remoteBindings: false,
});

try {
  const db = proxy.env.DB;
  if (command === 'create') {
    const { userId } = await createAccount(db, {
      email: values.email,
      name: values.name,
      role: values.role,
      password,
    });
    console.log(`Created ${values.role} account ${userId}.`);
    console.log('At the first sign-in (/admin/login) the user must set up an authenticator app.');
  } else if (command === 'set-password') {
    const { userId } = await setPassword(db, values.email, password);
    console.log(`Password replaced for account ${userId}; all of its sessions were signed out.`);
  } else {
    const { userId } = await resetTwoFactor(db, values.email);
    console.log(
      `Two-factor enrollment removed for account ${userId}; all sessions were signed out.`,
    );
    console.log('The next sign-in requires setting up the authenticator app again.');
  }
} catch (error) {
  process.exitCode = 1;
  if (error instanceof ProvisioningError) console.error(`Error: ${error.message}`);
  else throw error;
} finally {
  await proxy.dispose();
}
