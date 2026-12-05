import { useCallback, useEffect, useMemo, useState } from 'react';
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
    load();
  };

  const checkEveryRepository = () => {
    const quick = check.state.status === 'ready' && check.state.mode === 'quick' ? check.rows : null;
    setQuickRows(quick ?? []);
    void runFull(eligibleRepos, (target, call) => scanRepository(client, target, call), quick);
  };

  const items = useMemo<ListedAutomation[]>(() => {
    const live = check.state.status === 'ready' || check.state.status === 'full' ? check.state.rows : [];
    return flattenInventory(live, quickRows).map(({ automation, repo }) => {
      const known = knownRepos.get(repoKey(repo.full_name));
      const eligibility = known ? repoEligibility(known) : { eligible: true, reason: undefined };
      return { automation, repo: known ?? repo, blocked: eligibility.eligible ? undefined : eligibility.reason };
    });
  }, [check.state, quickRows, knownRepos]);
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
  };
}

export type AutomationInventory = ReturnType<typeof useAutomationInventory>;
