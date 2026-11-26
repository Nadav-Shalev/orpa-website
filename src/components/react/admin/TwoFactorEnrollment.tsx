import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react';

import type { EnrollmentResponse } from '@/lib/admin-auth';
import type { AdminLabels } from '@/i18n/utils';

import { enableTwoFactor, verifyTotp } from './auth-api';
import { navigate } from './navigation';
import QrCode from './QrCode';
import { ErrorAlert, inputClass, labelClass, SubmitButton } from './shared';
import { useAuthRequest } from './use-auth-request';

interface Props {
  labels: AdminLabels;
}

type Step =
  | { name: 'password' }
  | { name: 'connect'; enrollment: EnrollmentResponse }
  | { name: 'verify'; enrollment: EnrollmentResponse };

/** The base32 key from an otpauth URI, in groups of four for manual entry. */
export function manualKey(totpURI: string): string {
  const secret = new URL(totpURI).searchParams.get('secret') ?? '';
  return secret.match(/.{1,4}/g)?.join(' ') ?? '';
}

/**
 * Mandatory TOTP enrollment, in three steps:
 *   1. confirm the password → the server creates a new secret and recovery codes;
 *   2. scan the QR code (rendered locally) and save the recovery codes — confirmed before going on;
 *   3. enter a code from the app → enrollment completes and the session gets admin access.
 * The secret and the codes exist only in this component's memory (never in browser storage).
 * If the flow is interrupted, reloading starts at step 1 again and the server replaces the
 * unverified secret and codes.
 */
export default function TwoFactorEnrollment({ labels }: Props) {
  const [step, setStep] = useState<Step>({ name: 'password' });
  const [saved, setSaved] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const { state, run, reset } = useAuthRequest();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isFirstStep = useRef(true);
  const ids = {
    password: useId(),
    code: useId(),
    error: useId(),
    saved: useId(),
    codes: useId(),
  };
  const busy = state.status === 'submitting' || state.status === 'done';
  const error = state.status === 'error' ? state.error : null;

  // Moves keyboard and screen-reader focus to the new step's heading (DOM synchronization).
  useEffect(() => {
    if (isFirstStep.current) {
      isFirstStep.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step.name]);

  function onPasswordSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('password') ?? '');
    void run(
      (signal) => enableTwoFactor(password, signal),
      (enrollment) => {
        setSaved(false);
        setCopyStatus('idle');
        setStep({ name: 'connect', enrollment });
        return 'idle';
      },
    );
  }

  function onVerifySubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    void run(
      (signal) => verifyTotp(code, signal),
      (data) => {
        navigate(data.next);
        return 'done';
      },
    );
  }

  async function copyCodes(codes: readonly string[]) {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
  }

  const headingClass = 'text-start text-lg font-semibold text-slate-900 outline-none';

  if (step.name === 'password') {
    return (
      <form
        onSubmit={onPasswordSubmit}
        aria-describedby={error ? ids.error : undefined}
        className="flex flex-col gap-4"
      >
        <h2 ref={headingRef} tabIndex={-1} className={headingClass}>
          {labels['admin.setup.step1']}
        </h2>
        <ErrorAlert id={ids.error} labels={labels} error={error} />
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
            label={labels['admin.setup.start']}
            busyLabel={labels['admin.setup.starting']}
          />
        </div>
      </form>
    );
  }

  const { enrollment } = step;

  if (step.name === 'connect') {
    return (
      <div className="flex flex-col gap-6">
        <h2 ref={headingRef} tabIndex={-1} className={headingClass}>
          {labels['admin.setup.step2']}
        </h2>
        <section className="flex flex-col gap-3">
          <p className="text-start text-slate-700">{labels['admin.setup.scan']}</p>
          <div className="self-start rounded-md border border-slate-200 bg-white p-2">
            <QrCode value={enrollment.totpURI} label={labels['admin.setup.qrLabel']} />
          </div>
          <p className="text-start text-sm text-slate-700">{labels['admin.setup.manualKey']}</p>
          <p
            dir="ltr"
            className="self-start rounded bg-slate-100 px-3 py-2 font-mono text-sm break-all"
          >
            {manualKey(enrollment.totpURI)}
          </p>
        </section>
        <section aria-labelledby={ids.codes} className="flex flex-col gap-3">
          <h3 id={ids.codes} className="text-start font-semibold text-slate-900">
            {labels['admin.setup.recoveryTitle']}
          </h3>
          <p className="text-start text-sm text-slate-700">{labels['admin.setup.recoveryIntro']}</p>
          <ol
            dir="ltr"
            className="grid grid-cols-1 gap-2 rounded-md border border-amber-300 bg-amber-50 p-4 font-mono text-sm sm:grid-cols-2"
          >
            {enrollment.backupCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void copyCodes(enrollment.backupCodes)}
              className="min-h-11 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-100"
            >
              {labels['admin.setup.copy']}
            </button>
            <p aria-live="polite" className="text-sm text-slate-700">
              {copyStatus === 'copied' && labels['admin.setup.copied']}
              {copyStatus === 'failed' && labels['admin.setup.copyFailed']}
            </p>
          </div>
          <div className="flex items-start gap-2">
            <input
              id={ids.saved}
              type="checkbox"
              checked={saved}
              onChange={(event) => setSaved(event.target.checked)}
              className="mt-1 size-5"
            />
            <label htmlFor={ids.saved} className="text-start text-sm font-medium text-slate-900">
              {labels['admin.setup.saved']}
            </label>
          </div>
        </section>
        <div>
          <button
            type="button"
            disabled={!saved}
            onClick={() => {
              reset();
              setStep({ name: 'verify', enrollment });
            }}
            className="min-h-11 w-full rounded-md bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
          >
            {labels['admin.setup.toVerify']}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={onVerifySubmit}
      aria-describedby={error ? ids.error : undefined}
      className="flex flex-col gap-4"
    >
      <h2 ref={headingRef} tabIndex={-1} className={headingClass}>
        {labels['admin.setup.step3']}
      </h2>
      <p className="text-start text-slate-700">{labels['admin.setup.verifyIntro']}</p>
      <ErrorAlert id={ids.error} labels={labels} error={error} />
      <div>
        <label htmlFor={ids.code} className={labelClass}>
          {labels['admin.challenge.code']}
        </label>
        <input
          id={ids.code}
          name="code"
          type="text"
          dir="ltr"
          required
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          spellCheck={false}
          className={`${inputClass} font-mono tracking-widest`}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton
          busy={busy}
          label={labels['admin.setup.verify']}
          busyLabel={labels['admin.setup.verifying']}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            reset();
            setStep({ name: 'connect', enrollment });
          }}
          className="text-sm font-medium text-blue-800 underline disabled:opacity-60"
        >
          {labels['admin.setup.back']}
        </button>
      </div>
    </form>
  );
}
