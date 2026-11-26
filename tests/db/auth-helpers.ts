import { randomBytes } from 'node:crypto';

import { handleAuthRequest } from '@/server/auth/handler';
import { createAccount } from '@/server/auth/provisioning';
import type { Role } from '@/server/auth/roles';
import { getAuthContext, getAuthState, type AuthState } from '@/server/auth/session';

import { totpFromUri } from '../support/totp';
import { uid } from './helpers';

export const TEST_ORIGIN = 'http://localhost:4321';

/** A Worker `env` with a fresh fake secret for a test database. */
export function authEnv(db: D1Database, origin = TEST_ORIGIN) {
  return {
    DB: db,
    BETTER_AUTH_SECRET: randomBytes(32).toString('base64url'),
    BETTER_AUTH_URL: origin,
  };
}
export type AuthEnv = ReturnType<typeof authEnv>;

let ipCounter = 0;

/** A fake client IP from TEST-NET-3 (each browser gets its own rate-limit bucket). */
export function nextIp(): string {
  ipCounter += 1;
  return `203.0.113.${ipCounter % 250}`;
}

export interface CallResult {
  status: number;
  body: Record<string, unknown> | null;
  setCookies: string[];
  headers: Headers;
}

/** A browser-like client: cookie jar, same-origin `Origin` header, its own IP. */
export class Browser {
  readonly cookies = new Map<string, string>();

  constructor(
    readonly env: AuthEnv,
    readonly ip = nextIp(),
  ) {}

  cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  headers(extra: Record<string, string> = {}): Record<string, string> {
    const cookie = this.cookieHeader();
    return { 'cf-connecting-ip': this.ip, ...(cookie ? { cookie } : {}), ...extra };
  }

  store(setCookies: string[]): void {
    for (const header of setCookies) {
      const [pair = ''] = header.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index);
      if (/max-age=0/i.test(header)) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(index + 1));
    }
  }

  async post(
    endpoint: string,
    body: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<CallResult> {
    const response = await handleAuthRequest(
      new Request(`${this.env.BETTER_AUTH_URL}/api/auth/${endpoint}`, {
        method: 'POST',
        headers: this.headers({
          'content-type': 'application/json',
          origin: this.env.BETTER_AUTH_URL,
          ...extraHeaders,
        }),
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
      this.env,
    );
    const setCookies = response.headers.getSetCookie();
    this.store(setCookies);
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : null,
      setCookies,
      headers: response.headers,
    };
  }

  signIn(email: string, password: string) {
    return this.post('sign-in/email', { email, password });
  }

  async state(): Promise<AuthState> {
    const { auth } = getAuthContext(this.env);
    return getAuthState(auth, new Headers(this.headers()));
  }
}

export interface TestAccount {
  email: string;
  password: string;
  userId: string;
  role: Role;
}

export async function provision(db: D1Database, role: Role = 'admin'): Promise<TestAccount> {
  const email = `${uid(role)}@example.test`;
  const password = randomBytes(18).toString('base64url');
  const { userId } = await createAccount(db, { email, name: `Test ${role}`, role, password });
  return { email, password, userId, role };
}

/** TOTP code for a time step relative to now (Better Auth accepts one step before/after). */
export function codeFor(totpURI: string, stepOffset = 0): string {
  return totpFromUri(totpURI, Date.now() / 1000 + stepOffset * 30);
}

/** Signs in and completes enrollment; returns the browser (fully authenticated) and its secrets. */
export async function enrolledBrowser(env: AuthEnv, account: TestAccount) {
  const browser = new Browser(env);
  const signIn = await browser.signIn(account.email, account.password);
  if (signIn.body?.next !== '/admin/2fa/setup') throw new Error('expected enrollment');
  const enable = await browser.post('two-factor/enable', { password: account.password });
  const totpURI = enable.body?.totpURI as string;
  const backupCodes = enable.body?.backupCodes as string[];
  const verify = await browser.post('two-factor/verify-totp', { code: codeFor(totpURI) });
  if (verify.status !== 200) throw new Error(`enrollment failed: ${JSON.stringify(verify.body)}`);
  return { browser, totpURI, backupCodes };
}
