import { useId, type SubmitEvent } from 'react';

import type { AdminLabels } from '@/i18n/utils';

import { signIn } from './auth-api';
import { navigate } from './navigation';
import { ErrorAlert, inputClass, labelClass, SubmitButton } from './shared';
import { useAuthRequest } from './use-auth-request';

interface Props {
  labels: AdminLabels;
}

/** Email + password sign-in. The server decides the next step (TOTP challenge or enrollment). */
export default function LoginForm({ labels }: Props) {
  const { state, run } = useAuthRequest();
  const ids = { email: useId(), password: useId(), error: useId() };
  const busy = state.status === 'submitting' || state.status === 'done';
  const error = state.status === 'error' ? state.error : null;

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '');
    const password = String(form.get('password') ?? '');
    void run(
      (signal) => signIn(email, password, signal),
      (data) => {
        navigate(data.next);
        return 'done';
      },
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      aria-describedby={error ? ids.error : undefined}
      className="flex flex-col gap-4"
    >
      <ErrorAlert id={ids.error} labels={labels} error={error} />
      <div>
        <label htmlFor={ids.email} className={labelClass}>
          {labels['admin.signIn.email']}
        </label>
        <input
          id={ids.email}
          name="email"
          type="email"
          autoComplete="username"
          dir="ltr"
          required
          maxLength={320}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor={ids.password} className={labelClass}>
          {labels['admin.signIn.password']}
        </label>
        <input
          id={ids.password}
          name="password"
          type="password"
          autoComplete="current-password"
          dir="ltr"
          required
          maxLength={128}
          className={inputClass}
        />
      </div>
      <div>
        <SubmitButton
          busy={busy}
          label={labels['admin.signIn.submit']}
          busyLabel={labels['admin.signIn.submitting']}
        />
      </div>
    </form>
  );
}
