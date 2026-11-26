import { useId } from 'react';

import type { AdminLabels } from '@/i18n/utils';

import { signOut } from './auth-api';
import { navigate } from './navigation';
import { errorMessage } from './shared';
import { useAuthRequest } from './use-auth-request';

interface Props {
  labels: AdminLabels;
}

/** Signs out (the server deletes the session) and returns to the sign-in page. */
export default function SignOutButton({ labels }: Props) {
  const { state, run } = useAuthRequest();
  const errorId = useId();
  const busy = state.status === 'submitting' || state.status === 'done';

  function onClick() {
    void run(
      (signal) => signOut(signal),
      (data) => {
        navigate(data.next);
        return 'done';
      },
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        aria-busy={busy}
        aria-describedby={state.status === 'error' ? errorId : undefined}
        className="min-h-11 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100 disabled:opacity-60"
      >
        {busy ? labels['admin.signingOut'] : labels['admin.signOut']}
      </button>
      {state.status === 'error' && (
        <p id={errorId} role="alert" className="text-sm text-red-800">
          {errorMessage(labels, state.error)}
        </p>
      )}
    </div>
  );
}
