import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GitHubClient } from '../api/client';
import { hasProtectedBranch } from '../api/github';
import type { Repository } from '../api/types';

/** Whether a repository has a protected branch, from a classic branch protection rule or a ruleset. */
export type ProtectionStatus = 'checking' | 'yes' | 'no' | 'unknown';

export interface BranchProtection {
  statuses: ReadonlyMap<number, ProtectionStatus>;
  /** Checks the repositories not checked yet. Returns a function that drops the ones still waiting their turn. */
  ensure: (repos: readonly Repository[]) => () => void;
}

const CONCURRENCY = 6;
// Results arrive one by one; showing them in small batches keeps large lists from re-rendering per repository.
const FLUSH_MS = 120;

/**
 * One request per repository, checked as rows come into view and remembered for the session. The session provider is
 * keyed by user and organization, so a new session starts with an empty store.
 */
export function useBranchProtection(client: GitHubClient): BranchProtection {
  const [statuses, setStatuses] = useState<ReadonlyMap<number, ProtectionStatus>>(() => new Map());
  const known = useRef(new Map<number, ProtectionStatus>());
  const queue = useRef<Repository[]>([]);
  const active = useRef(0);
  const flushTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(flushTimer.current), []);

  const flush = useCallback(() => {
    if (flushTimer.current) return;
    flushTimer.current = window.setTimeout(() => {
      flushTimer.current = 0;
      setStatuses(new Map(known.current));
    }, FLUSH_MS);
  }, []);

  // Each worker takes repositories from the queue until it's empty.
  const startWorkers = useCallback(() => {
    const work = async () => {
      for (let repo = queue.current.shift(); repo; repo = queue.current.shift()) {
        let status: ProtectionStatus;
        try {
          status = (await hasProtectedBranch(client, repo.owner.login, repo.name)) ? 'yes' : 'no';
        } catch {
          status = 'unknown';
        }
        // A cancelled check may have dropped this entry while its request was in flight.
        if (known.current.get(repo.id) === 'checking') known.current.set(repo.id, status);
        flush();
      }
      active.current -= 1;
    };
    while (active.current < CONCURRENCY && queue.current.length > 0) {
      active.current += 1;
      void work();
    }
  }, [client, flush]);

  const ensure = useCallback(
    (repos: readonly Repository[]) => {
      const added: number[] = [];
      for (const repo of repos) {
        if (known.current.has(repo.id)) continue;
        known.current.set(repo.id, 'checking');
        queue.current.push(repo);
        added.push(repo.id);
      }
      if (added.length > 0) {
        flush();
        startWorkers();
      }
      return () => {
        if (added.length === 0) return;
        const drop = new Set(added);
        queue.current = queue.current.filter((repo) => {
          if (!drop.has(repo.id)) return true;
          known.current.delete(repo.id);
          return false;
        });
        flush();
      };
    },
    [flush, startWorkers],
  );

  return useMemo(() => ({ statuses, ensure }), [statuses, ensure]);
}
