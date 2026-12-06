import { useCallback, useEffect, useMemo, useState } from 'react';
import { CompanionUnavailableError, GitHubApiError, type GitHubClient, UnexpectedResponseError } from '../api/client';
import { checkProtectedBranches, type ProtectedBranches, queryBranchProtection } from '../api/github';
import { PROTECTION_BATCH } from '../api/queries';
import { sleep, waitToStartOver } from '../api/retry';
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
  /** Checks these repositories again ahead of everything else, even ones already answered. Returns a release function. */
  recheck: (repos: readonly Repository[]) => () => void;
  /** Why some repositories are being checked one request at a time, when that's down to this token or GitHub. */
  slowReason: string | null;
}

const CONCURRENCY = 6;
// Results arrive one by one; showing them in small batches keeps large lists from re-rendering per repository.
const FLUSH_MS = 120;
const SAVE_MS = 1000;
// How many GraphQL "no" answers are compared with REST before GraphQL is trusted for the session.
const VERIFY_SAMPLE = 3;
const MIN_SPLIT = 10;
// A rate-limited query waits and asks GraphQL again this many times before its repositories go to REST.
const RATE_LIMIT_ATTEMPTS = 6;
// GitHub allows GraphQL 60 seconds of server time a minute and says to estimate it by response time. Queries start only
// while the last minute's response time leaves room, so a check never runs into the limit and stalls.
const SERVER_TIME_MS = 45_000;
const MIN_SERVER_TIME_MS = 15_000;
const WINDOW_MS = 60_000;

/** Paces GraphQL queries by their response time. Returns a function to call when the query has answered. */
function serverTimeBudget() {
  const entries: { start: number; ms: number; done: boolean }[] = [];
  let estimate = 3000;
  let limit = SERVER_TIME_MS;
  const used = (now: number) => {
    while (entries[0]?.done && entries[0].start + WINDOW_MS <= now) entries.shift();
    return entries.reduce((sum, entry) => sum + (entry.done ? entry.ms : Math.max(estimate, now - entry.start)), 0);
  };
  return {
    async take(): Promise<() => void> {
      for (;;) {
        const now = Date.now();
        if (entries.length === 0 || used(now) + estimate <= limit) break;
        await sleep(Math.max(250, (entries[0]?.start ?? now) + WINDOW_MS - now));
      }
      const entry = { start: Date.now(), ms: 0, done: false };
      entries.push(entry);
      return () => {
        entry.ms = Date.now() - entry.start;
        entry.done = true;
        estimate = Math.round(estimate * 0.7 + entry.ms * 0.3);
      };
    },
    /** GitHub said slow down anyway: use less of the minute from now on. */
    backOff() {
      limit = Math.max(MIN_SERVER_TIME_MS, Math.round(limit * 0.7));
    },
  };
}

const RULESETS_ONLY =
  'GraphQL’s “No” answers didn’t match a direct check with this token, so repositories without an active ruleset are checked one request at a time.';
const NO_GRAPHQL = 'GraphQL isn’t available to this token, so every repository is checked one request at a time.';

/** A failure worth retrying in smaller pieces: a timeout, a server error, or a dropped connection. */
const isTransient = (error: unknown) =>
  error instanceof CompanionUnavailableError ||
  error instanceof UnexpectedResponseError ||
  (error instanceof GitHubApiError && error.status >= 500);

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
  const [slowReason, setSlowReason] = useState<string | null>(null);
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
    // GraphQL is trusted once a few of its "no" answers match REST. If one doesn't, its "yes" answers (an active ruleset
    // or a protected branch) still stand, and everything else goes over REST.
    let graphql: 'unverified' | 'trusted' | 'yes-only' | 'off' = 'unverified';
    const budget = serverTimeBudget();
    const ask = async (repos: Repository[], attempt = 0): Promise<Map<number, 'yes' | 'no'>> => {
      const done = await budget.take();
      try {
        const answers = await queryBranchProtection(client, repos);
        done();
        return answers;
      } catch (error) {
        done();
        if (error instanceof GitHubApiError && error.isRateLimited) budget.backOff();
        // A rate limit is waited out and the same repositories asked over GraphQL again, rather than one by one.
        const reason = 'GitHub’s GraphQL rate limit reached. Waiting before checking branch protection again.';
        if (await waitToStartOver(error, attempt, RATE_LIMIT_ATTEMPTS, { reason })) return ask(repos, attempt + 1);
        if (isTransient(error) && repos.length >= MIN_SPLIT) {
          // A big query can run out of time on GitHub's side: ask for half as many at once.
          const half = Math.ceil(repos.length / 2);
          const [first, second] = await Promise.all([ask(repos.slice(0, half), attempt), ask(repos.slice(half), attempt)]);
          return new Map([...first, ...second]);
        }
        if (!isTransient(error) && !(error instanceof GitHubApiError && error.isRateLimited)) {
          graphql = 'off';
          setSlowReason(NO_GRAPHQL);
        }
        return new Map();
      }
    };
    const checkBatch = async (repos: Repository[]): Promise<ReadonlyMap<number, 'yes' | 'no'>> => {
      if (graphql === 'off') return new Map();
      const answers = await ask(repos);
      if (graphql === 'unverified') {
        const sample = repos.filter((repo) => answers.get(repo.id) === 'no').slice(0, VERIFY_SAMPLE);
        for (const repo of sample) {
          let agrees = true;
          try {
            agrees = !(await checkOne(repo)).protected;
          } catch {
            // A failed REST check says nothing about GraphQL.
          }
          if (!agrees) {
            graphql = 'yes-only';
            setSlowReason(RULESETS_ONLY);
            break;
          }
        }
        if (graphql === 'unverified' && sample.length > 0) graphql = 'trusted';
      }
      if (graphql === 'yes-only') {
        for (const [id, answer] of answers) if (answer === 'no') answers.delete(id);
      }
      return answers;
    };
    const queue: ProtectionQueue<Repository> = new ProtectionQueue<Repository>({
      keyOf: (repo) => repo.id,
      checkBatch,
      batchSize: PROTECTION_BATCH,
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
  const recheck = useCallback((repos: readonly Repository[]) => store.queue.recheck(repos), [store]);

  return useMemo(
    () => ({ statuses, ensure, settle, recheck, slowReason }),
    [statuses, ensure, settle, recheck, slowReason],
  );
}
