/**
 * The Better Auth instance (email + password with mandatory TOTP). Server-only.
 *
 * Every security-relevant option is set explicitly: the built Worker runs in production mode but
 * tests run with NODE_ENV=test, and Better Auth relaxes several defaults outside production.
 * The browser never talks to Better Auth directly — `handleAuthRequest` (handler.ts) forwards
 * only allowlisted, validated requests.
 */
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { twoFactor } from 'better-auth/plugins';

import type { AuthConfig } from './config';
import { roles } from './roles';
import {
  authModelMapping,
  sessionAssurances,
  twoFactorSchemaMapping,
  type SessionAssurance,
} from './schema';

/** Fixed session lifetime after a completed second factor (owner decision: 8 hours, no refresh). */
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

/**
 * Lifetime of a password-only session. Such a session exists only before TOTP enrollment and only
 * allows enrolling; it never grants admin access.
 */
export const PASSWORD_SESSION_MAX_AGE_SECONDS = 15 * 60;

/** Better Auth endpoints whose sessions prove a second factor. */
export const SECOND_FACTOR_PATHS: ReadonlySet<string> = new Set([
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
]);

/** Issuer shown in authenticator apps (ASCII for maximum app compatibility). */
export const TOTP_ISSUER = 'Orpa Dolev';

/** Base path of the Better Auth handler (src/pages/api/auth/[...all].ts). */
export const AUTH_BASE_PATH = '/api/auth';

/** Only the level and the message are logged: extra arguments may contain user input. */
function log(level: 'debug' | 'info' | 'success' | 'warn' | 'error', message: string): void {
  if (level === 'error') console.error(`[auth] ${message}`);
  else if (level === 'warn') console.warn(`[auth] ${message}`);
}

export function buildAuthOptions(db: D1Database, config: AuthConfig) {
  return {
    appName: TOTP_ISSUER,
    database: db,
    secret: config.secret,
    baseURL: config.origin,
    basePath: AUTH_BASE_PATH,
    trustedOrigins: [config.origin],
    telemetry: { enabled: false },
    logger: { level: 'warn', log },

    emailAndPassword: {
      enabled: true,
      // Accounts are created only by the local CLI (scripts/auth-accounts-local.mjs).
      disableSignUp: true,
      autoSignIn: false,
      requireEmailVerification: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },

    user: {
      ...authModelMapping.user,
      additionalFields: {
        // Server-owned: `input: false` rejects it in every request body.
        role: { type: [...roles], required: true, input: false },
      },
    },

    session: {
      ...authModelMapping.session,
      expiresIn: SESSION_MAX_AGE_SECONDS,
      disableSessionRefresh: true,
      // No cookie cache: every request reads the session from D1, so revocation is immediate.
      cookieCache: { enabled: false },
      additionalFields: {
        assurance: {
          type: [...sessionAssurances],
          required: false,
          defaultValue: 'password',
          input: false,
        },
      },
    },

    account: {
      ...authModelMapping.account,
      accountLinking: { enabled: false },
    },

    verification: authModelMapping.verification,

    databaseHooks: {
      session: {
        create: {
          // Records how each session was established and fixes its lifetime. Only a session
          // created by a successful second-factor verification is 'two_factor'.
          before: async (session, context) => {
            const assurance: SessionAssurance =
              context?.path !== undefined && SECOND_FACTOR_PATHS.has(context.path)
                ? 'two_factor'
                : 'password';
            const lifetime =
              assurance === 'two_factor'
                ? SESSION_MAX_AGE_SECONDS
                : PASSWORD_SESSION_MAX_AGE_SECONDS;
            return {
              data: { ...session, assurance, expiresAt: new Date(Date.now() + lifetime * 1000) },
            };
          },
        },
      },
    },

    // Replaced by our atomic D1 limiter (limiter.ts), applied before requests reach Better Auth.
    rateLimit: { enabled: false },

    advanced: {
      database: { generateId: 'uuid' },
      // Cloudflare sets CF-Connecting-IP at the edge; never trust X-Forwarded-For.
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
      useSecureCookies: config.secureCookies,
      defaultCookieAttributes: { sameSite: 'strict', httpOnly: true, path: '/' },
      disableCSRFCheck: false,
      disableOriginCheck: false,
    },

    plugins: [
      twoFactor({
        issuer: TOTP_ISSUER,
        skipVerificationOnEnable: false,
        allowPasswordless: false,
        twoFactorTable: twoFactorSchemaMapping.twoFactor.modelName,
        schema: twoFactorSchemaMapping,
        totpOptions: { digits: 6, period: 30 },
        backupCodeOptions: { amount: 10, length: 10, storeBackupCodes: 'encrypted' },
        // Consecutive failed second-factor verifications per account (TOTP and recovery codes
        // share the counter) lock the account for an hour.
        accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 60 * 60 },
      }),
    ],
  } satisfies BetterAuthOptions;
}

function createAuthInstance(db: D1Database, config: AuthConfig) {
  return betterAuth(buildAuthOptions(db, config));
}

export type Auth = ReturnType<typeof createAuthInstance>;

// One instance per database binding and configuration (per Worker isolate).
const instances = new WeakMap<D1Database, Map<string, Auth>>();

export function getAuth(db: D1Database, config: AuthConfig): Auth {
  const key = `${config.origin}\n${config.secret}`;
  let byConfig = instances.get(db);
  if (!byConfig) {
    byConfig = new Map();
    instances.set(db, byConfig);
  }
  let auth = byConfig.get(key);
  if (!auth) {
    auth = createAuthInstance(db, config);
    byConfig.set(key, auth);
  }
  return auth;
}
