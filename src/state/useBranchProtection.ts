import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GitHubClient } from '../api/client';
import { checkProtectedBranches, type ProtectedBranches } from '../api/github';
import type { Repository } from '../api/types';
import { type ProtectionAnswer, ProtectionQueue, type ProtectionStatus } from './protectionQueue';

export type { ProtectionAnswer, ProtectionStatus } from './protectionQueue';

export interface BranchProtection {
  statuses: ReadonlyMap<number, ProtectionStatus>;
  /**
   * Checks the repositories not checked yet; `first` puts them ahead of the background check. Returns a function that
   * drops the ones still waiting, unless something else needs them.
   */
  ensure: (repos: readonly Repository[], options?: { first?: boolean }) => () => void;
  /** Waits until every one of these repositories has an answer. */
  settle: (repos: readonly Repository[], signal: AbortSignal) => Promise<ReadonlyMap<number, ProtectionAnswer>>;
}

const CONCURRENCY = 6;
// Results arrive one by one; showing them in small batches keeps large lists from re-rendering per repository.
const FLUSH_MS = 120;
const SAVE_MS = 1000;

type Validators = Map<number, ProtectedBranches>;

/** Earlier answers with their ETags, kept for this tab only: repository IDs, ETags, and yes or no. Never the token. */
function loadValidators(storageKey: string): Validators {
  const validators: Validators = new Map();
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(storageKey) ?? '[]');
    if (!Array.isArray(parsed)) return validators;
    for (const entry of parsed) {
      if (!Array.isArray(entry)) continue;
      const [id, etag, isProtected] = entry as unknown[];
      if (typeof id === 'number' && typeof etag === 'string' && typeof isProtected === 'boolean') {
        validators.set(id, { etag, protected: isProtected });
      }
    }
  } catch {
    // Unreadable storage only means every repository is asked in full.
  }
  return validators;
}

function saveValidators(storageKey: string, validators: Validators) {
  const entries = [...validators].map(([id, answer]) => [id, answer.etag, answer.protected]);
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(entries));
  } catch {
    // Storage can be full or unavailable; the next sign-in then asks in full.
  }
}

/**
 * GitHub's repository list doesn't say whether branches are protected, so each repository takes one request. The
 * session checks every repository once in the background, and views put the rows they show first. Answers are kept
 * with GitHub's ETags for this tab, so signing in again (a refresh signs out) asks GitHub whether each answer changed:
 * unchanged ones come back as 304, which doesn't count against the hourly rate limit, and nothing is shown until GitHub
 * has answered. The session provider is keyed by user and organization, so the client and key never change here.
 */
export function useBranchProtection(client: GitHubClient, storageKey: string): BranchProtection {
  const [statuses, setStatuses] = useState<ReadonlyMap<number, ProtectionStatus>>(() => new Map());
  const [store] = useState(() => {
    let flushTimer = 0;
    let saveTimer = 0;
    const validators = loadValidators(storageKey);
    const queue: ProtectionQueue<Repository> = new ProtectionQueue<Repository>({
      keyOf: (repo) => repo.id,
      check: async (repo) => {
        const answer = await checkProtectedBranches(client, repo.owner.login, repo.name, validators.get(repo.id));
        if (answer.etag) validators.set(repo.id, answer);
        else validators.delete(repo.id);
        if (!saveTimer) {
          saveTimer = window.setTimeout(() => {
            saveTimer = 0;
            saveValidators(storageKey, validators);
          }, SAVE_MS);
        }
        return answer.protected ? 'yes' : 'no';
      },
      concurrency: CONCURRENCY,
      onChange: () => {
        if (flushTimer) return;
        flushTimer = window.setTimeout(() => {
          flushTimer = 0;
          setStatuses(queue.snapshot());
        }, FLUSH_MS);
      },
    });
    const stop = () => {
      window.clearTimeout(flushTimer);
      if (saveTimer) {
        window.clearTimeout(saveTimer);
        saveTimer = 0;
        saveValidators(storageKey, validators);
      }
    };
    return { queue, stop };
  });

  useEffect(() => {
    return store.stop;
  }, [store]);

  const ensure = useCallback(
    (repos: readonly Repository[], options?: { first?: boolean }) => store.queue.ensure(repos, options),
    [store],
  );
  const settle = useCallback(
    (repos: readonly Repository[], signal: AbortSignal) => store.queue.settle(repos, signal),
    [store],
  );

  return useMemo(() => ({ statuses, ensure, settle }), [statuses, ensure, settle]);
}
