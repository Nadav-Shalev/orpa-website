import { adminPaths } from '@/lib/admin-auth';
import type { AdminLabels } from '@/i18n/utils';

import type { ClientErrorCode } from './auth-api';

/** Translated message for an error code. Server text is never shown. */
export function errorMessage(labels: AdminLabels, error: ClientErrorCode): string {
  switch (error) {
    case 'invalid_credentials':
      return labels['admin.error.invalidCredentials'];
    case 'invalid_password':
      return labels['admin.error.invalidPassword'];
    case 'invalid_code':
      return labels['admin.error.invalidCode'];
    case 'challenge_expired':
      return labels['admin.error.challengeExpired'];
    case 'session_expired':
      return labels['admin.error.sessionExpired'];
    case 'locked':
      return labels['admin.error.locked'];
    case 'rate_limited':
      return labels['admin.error.rateLimited'];
    case 'unavailable':
      return labels['admin.error.unavailable'];
    case 'network_error':
      return labels['admin.error.network'];
    default:
      return labels['admin.error.generic'];
  }
}

/** Errors after which the user must start over at the sign-in page. */
function needsNewSignIn(error: ClientErrorCode): boolean {
  return error === 'challenge_expired' || error === 'session_expired' || error === 'forbidden';
}

interface ErrorAlertProps {
  id: string;
  labels: AdminLabels;
  error: ClientErrorCode | null;
}

/** Announced error message (role="alert"), with a sign-in link when the flow has expired. */
export function ErrorAlert({ id, labels, error }: ErrorAlertProps) {
  if (!error) return null;
  return (
    <div
      id={id}
      role="alert"
      className="rounded-md border border-red-300 bg-red-50 p-3 text-start text-sm text-red-900"
    >
      <p>{errorMessage(labels, error)}</p>
      {needsNewSignIn(error) && (
        <p className="mt-2">
          <a href={adminPaths.signIn} className="font-medium underline">
            {labels['admin.signInAgain']}
          </a>
        </p>
      )}
    </div>
  );
}

interface SubmitButtonProps {
  busy: boolean;
  label: string;
  busyLabel: string;
  disabled?: boolean;
}

/** Primary submit button; disabled (and labelled as in progress) while busy. */
export function SubmitButton({ busy, label, busyLabel, disabled = false }: SubmitButtonProps) {
  return (
    <button
      type="submit"
      disabled={busy || disabled}
      aria-busy={busy}
      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
    >
      {busy && (
        <span
          aria-hidden="true"
          className="size-4 rounded-full border-2 border-white/40 border-t-white motion-safe:animate-spin"
        />
      )}
      {busy ? busyLabel : label}
    </button>
  );
}

export const inputClass =
  'mt-1 block w-full min-h-11 rounded-md border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 shadow-sm focus:border-blue-700';

export const labelClass = 'block text-start text-sm font-medium text-slate-800';
