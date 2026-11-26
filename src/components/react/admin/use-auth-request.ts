import { useCallback, useEffect, useRef, useState } from 'react';

import type { AuthResult, ClientErrorCode } from './auth-api';

export type RequestState =
  | { status: 'idle' }
  | { status: 'submitting' }
  /** Succeeded; the island is moving on (navigating), so controls stay disabled. */
  | { status: 'done' }
  | { status: 'error'; error: ClientErrorCode };

/**
 * Runs one authentication request at a time: re-entry while a request is in flight is ignored
 * (no duplicate submissions), and the request is aborted when the component unmounts (no stale
 * responses).
 */
export function useAuthRequest() {
  const [state, setState] = useState<RequestState>({ status: 'idle' });
  const inFlight = useRef(false);
  const controller = useRef<AbortController | null>(null);

  // Synchronizes with the network: cancel the pending request on unmount.
  useEffect(() => () => controller.current?.abort(), []);

  const run = useCallback(
    async <T>(
      request: (signal: AbortSignal) => Promise<AuthResult<T>>,
      onSuccess: (data: T) => 'done' | 'idle',
    ): Promise<void> => {
      if (inFlight.current) return;
      inFlight.current = true;
      const current = new AbortController();
      controller.current = current;
      setState({ status: 'submitting' });
      const result = await request(current.signal);
      if (current.signal.aborted) return;
      inFlight.current = false;
      if (result.ok) setState({ status: onSuccess(result.data) });
      else setState({ status: 'error', error: result.error });
    },
    [],
  );

  const reset = useCallback(() => setState({ status: 'idle' }), []);

  return { state, run, reset };
}
