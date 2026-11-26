import { useId, useState, type SubmitEvent } from 'react';

import type { AdminLabels } from '@/i18n/utils';

import { verifyBackupCode, verifyTotp } from './auth-api';
import { navigate } from './navigation';
import { ErrorAlert, inputClass, labelClass, SubmitButton } from './shared';
import { useAuthRequest } from './use-auth-request';

interface Props {
  labels: AdminLabels;
}

type Mode = 'authenticator' | 'recovery';

/** Second step of sign-in: a code from the authenticator app, or a one-time recovery code. */
export default function TwoFactorChallenge({ labels }: Props) {
  const [mode, setMode] = useState<Mode>('authenticator');
  const { state, run, reset } = useAuthRequest();
  const ids = { code: useId(), intro: useId(), error: useId() };
  const busy = state.status === 'submitting' || state.status === 'done';
  const error = state.status === 'error' ? state.error : null;
  const recovery = mode === 'recovery';

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    const verify = recovery ? verifyBackupCode : verifyTotp;
    void run(
      (signal) => verify(code, signal),
      (data) => {
        navigate(data.next);
        return 'done';
      },
    );
  }

  function switchMode() {
    reset();
    setMode(recovery ? 'authenticator' : 'recovery');
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        // A new form per mode: the code field starts empty and its attributes change.
        key={mode}
        onSubmit={onSubmit}
        aria-describedby={error ? ids.error : undefined}
        className="flex flex-col gap-4"
      >
        <p id={ids.intro} className="text-start text-slate-700">
          {recovery ? labels['admin.challenge.recoveryIntro'] : labels['admin.challenge.intro']}
        </p>
        <ErrorAlert id={ids.error} labels={labels} error={error} />
        <div>
          <label htmlFor={ids.code} className={labelClass}>
            {recovery ? labels['admin.challenge.recoveryCode'] : labels['admin.challenge.code']}
          </label>
          <input
            id={ids.code}
            name="code"
            type="text"
            dir="ltr"
            required
            aria-describedby={ids.intro}
            autoComplete={recovery ? 'off' : 'one-time-code'}
            inputMode={recovery ? 'text' : 'numeric'}
            pattern={recovery ? undefined : '[0-9]{6}'}
            maxLength={recovery ? 32 : 6}
            spellCheck={false}
            className={`${inputClass} font-mono tracking-widest`}
          />
        </div>
        <div>
          <SubmitButton
            busy={busy}
            label={labels['admin.challenge.submit']}
            busyLabel={labels['admin.challenge.submitting']}
          />
        </div>
      </form>
      <button
        type="button"
        onClick={switchMode}
        disabled={busy}
        className="self-start text-start text-sm font-medium text-blue-800 underline disabled:opacity-60"
      >
        {recovery
          ? labels['admin.challenge.useAuthenticator']
          : labels['admin.challenge.useRecoveryCode']}
      </button>
    </div>
  );
}
