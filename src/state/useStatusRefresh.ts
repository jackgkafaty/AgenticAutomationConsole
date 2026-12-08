import { useCallback, useEffect, useRef, useState } from 'react';
import { type GitHubClient, isAbortError } from '../api/client';
import { describeError, isNotFound } from '../api/errors';
import { getAutomation } from '../api/github';
import type { Automation } from '../api/types';
import type { ListedAutomation } from '../lib/inventory';
import { scanWithConcurrency } from '../lib/scan';

/** Automations read again at once; the client's pacing keeps them within GitHub's limits. */
const AT_ONCE = 4;
/** How long the button says the status was refreshed. */
const RECENT_MS = 2500;

export type StatusRefresh =
  | { status: 'idle' }
  | { status: 'running'; total: number; checked: number }
  | {
      status: 'done';
      total: number;
      /** Deleted outside the console since the list loaded. */
      gone: number;
      failed: number;
      /** The first automation that couldn't be read, as `octo/repo: why`. */
      firstFailure: string | null;
      /** Finished a moment ago, so the button can say so. */
      recent: boolean;
    };

type Outcome = { kind: 'read'; automation: Automation } | { kind: 'gone' } | { kind: 'failed'; why: string };

/**
 * Reads the given automations again, such as the ones on screen, without reloading the whole list: what GitHub now has
 * for each, such as whether it's enabled, replaces what's listed, and ones deleted outside the console leave the list.
 */
export function useStatusRefresh(
  client: GitHubClient,
  { onUpdate, onGone }: { onUpdate: (automation: Automation) => void; onGone: (ids: string[]) => void },
) {
  const [state, setState] = useState<StatusRefresh>({ status: 'idle' });
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    if (state.status !== 'done' || !state.recent) return undefined;
    const timer = window.setTimeout(
      () => setState((current) => (current.status === 'done' ? { ...current, recent: false } : current)),
      RECENT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [state]);

  const refresh = useCallback(
    async (items: readonly ListedAutomation[]) => {
      controller.current?.abort();
      const current = new AbortController();
      controller.current = current;
      const { signal } = current;
      const gone: string[] = [];
      let failed = 0;
      let firstFailure: string | null = null;
      setState({ status: 'running', total: items.length, checked: 0 });
      try {
        await scanWithConcurrency(
          items,
          async ({ repo, automation }): Promise<Outcome> => {
            try {
              return { kind: 'read', automation: await getAutomation(client, repo.owner.login, repo.name, automation.id, { signal }) };
            } catch (error) {
              if (isAbortError(error)) throw error;
              if (isNotFound(error)) return { kind: 'gone' };
              return { kind: 'failed', why: describeError(error, 'automations') };
            }
          },
          {
            concurrency: AT_ONCE,
            signal,
            onResult: (item, outcome, checked) => {
              if (outcome.kind === 'read') onUpdate(outcome.automation);
              else if (outcome.kind === 'gone') gone.push(item.automation.id);
              else {
                failed += 1;
                firstFailure ??= `${item.repo.full_name}: ${outcome.why}`;
              }
              setState({ status: 'running', total: items.length, checked });
            },
          },
        );
      } catch (error) {
        if (isAbortError(error) || signal.aborted) return;
        throw error;
      }
      if (signal.aborted) return;
      if (gone.length > 0) onGone(gone);
      setState({ status: 'done', total: items.length, gone: gone.length, failed, firstFailure, recent: true });
    },
    [client, onUpdate, onGone],
  );

  return { state, refresh };
}
