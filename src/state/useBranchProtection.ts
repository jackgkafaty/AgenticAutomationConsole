import { useCallback, useEffect, useMemo, useState } from 'react';
import { BACKGROUND_CONNECTIONS, type GitHubApiError, type GitHubClient } from '../api/client';
import { checkProtectedBranches, type ProtectedBranches } from '../api/github';
import type { Repository } from '../api/types';
import { type ProtectionPause, rateLimitPause, reservePause } from './protectionPause';
import { type ProtectionAnswer, ProtectionQueue, type ProtectionStatus } from './protectionQueue';

export type { ProtectionPause } from './protectionPause';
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
  /**
   * Holds back the background check, so something the person is waiting for, such as their automations loading, gets
   * its connections and GitHub's request rate. Repositories asked for first or waited on, such as for an export, still
   * go. Returns a release function.
   */
  hold: () => () => void;
  /**
   * Why checks are paused and until when: the background check keeps the last of GitHub's hourly limit for your own
   * actions, and a rate limit from GitHub pauses every request.
   */
  pause: ProtectionPause | null;
}

// As many at a time as the client lets background reads use, within its shared 12 a second: GitHub accepts that pace
// steadily, without stalling.
const CONCURRENCY = BACKGROUND_CONNECTIONS;
// Results arrive one by one; showing them in small batches keeps large lists from re-rendering per repository.
const FLUSH_MS = 120;
const SAVE_MS = 1000;
// The background check waits while GitHub's hourly REST quota is this low, keeping the rest for what you do.
const QUOTA_RESERVE = 250;
// How long a background check giving way waits before looking again.
const YIELD_STEP_MS = 1000;
const GIVING_WAY: ProtectionPause = {
  until: Number.POSITIVE_INFINITY,
  summary: 'waiting while your automations load',
  detail:
    'The background check waits while your automations load, so they load as fast as GitHub allows, then carries on. Repositories you open, select, or export are still checked.',
  givingWay: true,
};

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
 * the background with one REST request each, and views put the rows they show first, so they're answered next. Answers
 * are kept with GitHub's ETags for this tab, so signing in again (a refresh signs out) asks GitHub whether each changed:
 * unchanged ones come back as 304, which doesn't count against the hourly rate limit. Nothing is shown until GitHub has
 * answered. The session provider is keyed by user and organization, so the client and key never change here.
 */
export function useBranchProtection(client: GitHubClient, storageKey: string): BranchProtection {
  const [statuses, setStatuses] = useState<ReadonlyMap<number, ProtectionStatus>>(() => new Map());
  const [pause, setPause] = useState<ProtectionPause | null>(null);
  const [store] = useState(() => {
    let flushTimer = 0;
    let saveTimer = 0;
    let quota: ProtectedBranches['quota'];
    // The background check's own wait for the hourly reset, and GitHub's rate limit pause on every request.
    let reserve: ProtectionPause | null = null;
    let rateLimit: ProtectionPause | null = null;
    // Holds taken by something the person is waiting for, such as their automations loading.
    let holds = 0;
    let shown: ProtectionPause | null = null;
    let expiryTimer = 0;
    // A rate limit holds everything, so it's the one shown; each pause clears itself when its time comes.
    const publish = () => {
      const now = Date.now();
      if (rateLimit && rateLimit.until <= now) rateLimit = null;
      if (reserve && reserve.until <= now) reserve = null;
      const next = rateLimit ?? reserve ?? (holds > 0 ? GIVING_WAY : null);
      window.clearTimeout(expiryTimer);
      expiryTimer = next && Number.isFinite(next.until) ? window.setTimeout(publish, next.until - now + 50) : 0;
      if (next?.detail === shown?.detail) return;
      shown = next;
      setPause(next);
    };
    const onRateLimitPause = (until: number, error: GitHubApiError) => {
      rateLimit = rateLimitPause(error, until);
      publish();
    };
    const validators = loadValidators(storageKey);
    const checkOne = async (repo: Repository) => {
      const answer = await checkProtectedBranches(client, repo.owner.login, repo.name, validators.get(repo.id), {
        background: true,
      });
      if (answer.quota) quota = answer.quota;
      if (answer.etag) validators.set(repo.id, { protected: answer.protected, etag: answer.etag });
      else validators.delete(repo.id);
      if (!saveTimer) {
        saveTimer = window.setTimeout(() => {
          saveTimer = 0;
          saveValidators(storageKey, validators);
        }, SAVE_MS);
      }
      return answer;
    };
    const holdBackground = () => {
      const now = Date.now();
      const next = reservePause(quota, QUOTA_RESERVE, now);
      if (next?.detail !== reserve?.detail) {
        reserve = next;
        publish();
      }
      return next ? next.until - now : 0;
    };
    const yieldBackground = () => (holds > 0 ? YIELD_STEP_MS : 0);
    const hold = () => {
      holds += 1;
      publish();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds -= 1;
        publish();
      };
    };
    const queue: ProtectionQueue<Repository> = new ProtectionQueue<Repository>({
      keyOf: (repo) => repo.id,
      check: async (repo) => ((await checkOne(repo)).protected ? 'yes' : 'no'),
      concurrency: CONCURRENCY,
      holdBackground,
      yieldBackground,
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
      flushTimer = 0;
      window.clearTimeout(expiryTimer);
      expiryTimer = 0;
      if (saveTimer) {
        window.clearTimeout(saveTimer);
        saveTimer = 0;
        saveValidators(storageKey, validators);
      }
    };
    return { queue, stop, onRateLimitPause, publish, hold };
  });

  useEffect(() => {
    const unsubscribe = client.onRateLimitPause(store.onRateLimitPause);
    // After a remount, such as a hot reload in development, a pause on screen still clears when its time comes.
    store.publish();
    return () => {
      unsubscribe();
      store.stop();
    };
  }, [client, store]);

  const ensure = useCallback(
    (repos: readonly Repository[], options?: { first?: boolean }) => store.queue.ensure(repos, options),
    [store],
  );
  const settle = useCallback(
    (repos: readonly Repository[], signal: AbortSignal) => store.queue.settle(repos, signal),
    [store],
  );
  const recheck = useCallback((repos: readonly Repository[]) => store.queue.recheck(repos), [store]);
  const hold = useCallback(() => store.hold(), [store]);

  return useMemo(() => ({ statuses, ensure, settle, recheck, hold, pause }), [statuses, ensure, settle, recheck, hold, pause]);
}
