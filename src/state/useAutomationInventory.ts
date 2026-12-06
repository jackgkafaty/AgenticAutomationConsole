import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Automation } from '../api/types';
import { repoEligibility } from '../lib/eligibility';
import { flattenInventory, type InventoryRow, type ListedAutomation, quickInventory, repoKey, scanRepository } from '../lib/inventory';
import { useSession } from './session';
import { useRepoCheck } from './useRepoCheck';

/**
 * The organization's agent automations, straight from GitHub's automation API, so only automations that exist are
 * listed: the caller's own in one request, and on request every repository checked for shared automations others made.
 */
export function useAutomationInventory() {
  const { session, repos } = useSession();
  const { client } = session;
  const org = session.org.login;
  const check = useRepoCheck<InventoryRow>();
  const { runQuick, runFull, stopFull } = check;
  // Your automations stay listed while every repository is checked, including ones in repositories the check skips.
  const [quickRows, setQuickRows] = useState<InventoryRow[]>([]);
  // Changes made here show right away, without asking GitHub for the whole list again.
  const [updates, setUpdates] = useState<ReadonlyMap<string, Automation>>(() => new Map());
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(() => new Set());

  const knownRepos = useMemo(() => new Map(repos.repos.map((repo) => [repoKey(repo.full_name), repo])), [repos.repos]);
  const eligibleRepos = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible), [repos.repos]);

  const load = useCallback(() => {
    void runQuick((signal) => quickInventory(client, org, { signal }));
  }, [client, org, runQuick]);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = () => {
    setQuickRows([]);
    setUpdates(new Map());
    setDeleted(new Set());
    load();
  };

  const applyUpdate = useCallback((automation: Automation) => {
    setUpdates((previous) => new Map(previous).set(automation.id, automation));
  }, []);

  const markDeleted = useCallback((ids: Iterable<string>) => {
    setDeleted((previous) => new Set([...previous, ...ids]));
  }, []);

  const checkEveryRepository = () => {
    const quick = check.state.status === 'ready' && check.state.mode === 'quick' ? check.rows : null;
    setQuickRows(quick ?? []);
    void runFull(eligibleRepos, (target, call) => scanRepository(client, target, call), quick);
  };

  const items = useMemo<ListedAutomation[]>(() => {
    const live = check.state.status === 'ready' || check.state.status === 'full' ? check.state.rows : [];
    return flattenInventory(live, quickRows)
      .filter(({ automation }) => !deleted.has(automation.id))
      .map(({ automation, repo }) => {
        const known = knownRepos.get(repoKey(repo.full_name));
        const eligibility = known ? repoEligibility(known) : { eligible: true, reason: undefined };
        const update = updates.get(automation.id);
        return {
          automation: update ? { ...automation, ...update } : automation,
          repo: known ?? repo,
          blocked: eligibility.eligible ? undefined : eligibility.reason,
        };
      });
  }, [check.state, quickRows, knownRepos, updates, deleted]);
  const scanErrors = check.state.status === 'ready' && check.state.mode === 'full' ? check.state.rows.filter((row) => row.error) : [];

  return {
    org,
    check,
    items,
    scanErrors,
    eligibleCount: eligibleRepos.length,
    reposLoading: repos.status === 'loading',
    refresh,
    checkEveryRepository,
    stopFull,
    applyUpdate,
    markDeleted,
  };
}

export type AutomationInventory = ReturnType<typeof useAutomationInventory>;
