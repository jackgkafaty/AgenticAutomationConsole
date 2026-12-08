import { useEffect, useRef, useState } from 'react';
import { GitHubApiError, isAbortError, sleep } from '../api/client';
import { describeError } from '../api/errors';
import { checkGitHubSignIn, type DeviceCode, type IssuedToken, startGitHubSignIn } from '../api/signIn';

export type DeviceSignIn =
  | { status: 'starting' }
  | { status: 'waiting'; code: DeviceCode; expiresAt: number }
  | { status: 'authorized' }
  | { status: 'expired' }
  | { status: 'denied' }
  | { status: 'error'; message: string };

/** Checks that fail in a row, such as while the network drops, before sign-in gives up. */
const FAILED_CHECKS_LIMIT = 3;

/**
 * Runs GitHub's device sign-in: gets a code, then checks as often as GitHub allows until the person enters it and
 * authorizes the console, the code expires, or they decline. A new `attempt` starts over with a new code.
 */
export function useDeviceSignIn(attempt: number, onToken: (issued: IssuedToken) => void): DeviceSignIn {
  const [state, setState] = useState<{ attempt: number; value: DeviceSignIn }>({ attempt: -1, value: { status: 'starting' } });
  const handler = useRef(onToken);

  useEffect(() => {
    handler.current = onToken;
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const set = (value: DeviceSignIn) => {
      if (!signal.aborted) setState({ attempt, value });
    };
    void (async () => {
      try {
        const code = await startGitHubSignIn(signal);
        const expiresAt = Date.now() + code.expiresIn * 1000;
        set({ status: 'waiting', code, expiresAt });
        let interval = code.interval;
        let failures = 0;
        for (;;) {
          await sleep(interval * 1000, signal);
          if (Date.now() >= expiresAt) return set({ status: 'expired' });
          let check;
          try {
            check = await checkGitHubSignIn(code.deviceCode, signal);
            failures = 0;
          } catch (error) {
            // A dropped connection or a hiccup at GitHub is checked again; a refused request isn't.
            const final = error instanceof GitHubApiError && error.status < 500;
            failures += 1;
            if (final || failures >= FAILED_CHECKS_LIMIT || isAbortError(error)) throw error;
            continue;
          }
          if (check.status === 'authorized') {
            set({ status: 'authorized' });
            handler.current(check);
            return;
          }
          if (check.status === 'expired' || check.status === 'denied') return set({ status: check.status });
          // GitHub asks for more time between checks; it says how much, or adds five seconds.
          if (check.status === 'slow_down') interval = check.interval ?? interval + 5;
        }
      } catch (error) {
        if (signal.aborted || isAbortError(error)) return;
        set({ status: 'error', message: describeError(error) });
      }
    })();
    return () => controller.abort();
  }, [attempt]);

  return state.attempt === attempt ? state.value : { status: 'starting' };
}
