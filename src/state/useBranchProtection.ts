import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GitHubClient } from '../api/client';
import { GitHubApiError } from '../api/client';
import { checkProtectedBranches, type ProtectedBranches, queryBranchProtection } from '../api/github';
import { MAX_NODE_IDS } from '../api/queries';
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
// How many GraphQL "no" answers are compared with REST before GraphQL is trusted for the session.
const VERIFY_SAMPLE = 2;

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
 * GitHub's repository list doesn't say whether branches are protected. The session checks every repository once in
 * the background, and views put the rows they show first. One GraphQL query answers up to 100 repositories at a time,
 * from GraphQL's own rate limit; repositories it can't answer, such as ones where the token isn't an admin and so
 * can't see classic rules, take one REST request each. Those answers are kept with GitHub's ETags for this tab, so
 * signing in again (a refresh signs out) asks GitHub whether each changed: unchanged ones come back as 304, which
 * doesn't count against the hourly rate limit. Nothing is shown until GitHub has answered. The session provider is
 * keyed by user and organization, so the client and key never change here.
 */
export function useBranchProtection(client: GitHubClient, storageKey: string): BranchProtection {
  const [statuses, setStatuses] = useState<ReadonlyMap<number, ProtectionStatus>>(() => new Map());
  const [store] = useState(() => {
    let flushTimer = 0;
    let saveTimer = 0;
    const validators = loadValidators(storageKey);
    const checkOne = async (repo: Repository) => {
      const answer = await checkProtectedBranches(client, repo.owner.login, repo.name, validators.get(repo.id));
      if (answer.etag) validators.set(repo.id, answer);
      else validators.delete(repo.id);
      if (!saveTimer) {
        saveTimer = window.setTimeout(() => {
          saveTimer = 0;
          saveValidators(storageKey, validators);
        }, SAVE_MS);
      }
      return answer;
    };
    // GraphQL is trusted once a few of its admin "no" answers match REST; a token it can't see classic rules with
    // fails that check, and every repository then goes over REST.
    let graphql: 'unverified' | 'trusted' | 'off' = 'unverified';
    const checkBatch = async (repos: Repository[]): Promise<ReadonlyMap<number, 'yes' | 'no'>> => {
      if (graphql === 'off') return new Map();
      let answers: Map<number, 'yes' | 'no'>;
      try {
        answers = await queryBranchProtection(client, repos);
      } catch (error) {
        if (!(error instanceof GitHubApiError) || !error.isRateLimited) graphql = 'off';
        return new Map();
      }
      if (graphql === 'unverified') {
        const sample = repos.filter((repo) => answers.get(repo.id) === 'no').slice(0, VERIFY_SAMPLE);
        for (const repo of sample) {
          if ((await checkOne(repo)).protected) {
            graphql = 'off';
            return new Map();
          }
        }
        if (sample.length > 0) graphql = 'trusted';
      }
      return answers;
    };
    const queue: ProtectionQueue<Repository> = new ProtectionQueue<Repository>({
      keyOf: (repo) => repo.id,
      checkBatch,
      batchSize: MAX_NODE_IDS,
      check: async (repo) => {
        const answer = await checkOne(repo);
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
