import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BACKGROUND_CONNECTIONS, isAbortError, sleep } from '../api/client';
import { describeError } from '../api/errors';
import type { Automation, Repository } from '../api/types';
import { repoEligibility } from '../lib/eligibility';
import {
  createdBy,
  flattenInventory,
  type InventoryItem,
  type InventoryRow,
  type ListedAutomation,
  quickInventory,
  recheckingRows,
  repoKey,
  scanRepository,
} from '../lib/inventory';
import { SearchFirstOrder, type SearchFirstProgress } from '../lib/searchFirstOrder';
import { useSession } from './session';
import { useRepoCheck } from './useRepoCheck';

/**
 * How long GitHub's list of your automations may stay silent before repositories are checked directly. With thousands,
 * GitHub takes about two minutes to send any of that list; one repository's list takes under a second.
 */
const EARLY_CHECK_AFTER_MS = 3_000;
/**
 * Repositories checked directly at once, on top of the connections kept for background reads: the two a browser has
 * left for the page itself. Each check takes under a second, so anything else the page asks for waits no longer.
 */
const DIRECT_CHECK_FOREGROUND = 2;
// The pace over this long sets the estimate of what's left, so a slow start, such as while repositories still list,
// doesn't skew it.
const PACE_WINDOW_MS = 30_000;

/** Your automations found by checking repositories directly, while GitHub's list of them loads or after it fails. */
interface DirectCheck {
  rows: InventoryRow[];
  /** Repositories checked so far. */
  checked: number;
  /** Every repository has been checked. */
  finished: boolean;
  /** When checking began, in epoch milliseconds. */
  startedAt: number;
  /** Repositories matching the list's search go first: how far those have got. */
  searchFirst: SearchFirstProgress | null;
  /** Repositories checked a second, recently. */
  perSecond: number;
  /** Repositories that couldn't be checked, even on a second try, such as `octo/repo: why` for the first of them. */
  failed: number;
  firstFailure: string | null;
  /** Why checking stopped before every repository was checked, such as GitHub rejecting the token. */
  stoppedBy: string | null;
}

const NO_DIRECT_CHECK: DirectCheck = {
  rows: [],
  checked: 0,
  finished: false,
  startedAt: 0,
  searchFirst: null,
  perSecond: 0,
  failed: 0,
  firstFailure: null,
  stoppedBy: null,
};

/**
 * The organization's agent automations, straight from GitHub's automation API, so only automations that exist are
 * listed: the caller's own from GitHub's list of them, and on request every repository checked for shared automations
 * others made. That list can take minutes with thousands, so they show as they arrive. Meanwhile repositories are
 * checked directly, several at once, so yours start showing within seconds; if GitHub's list fails, as it can with
 * thousands, the direct check goes on through every repository so the list still completes. Repositories whose names
 * match `search`, the list's search, are checked first, so a search fills in within seconds.
 */
export function useAutomationInventory(search = '') {
  const { session, repos, protection } = useSession();
  const { hold: holdProtection } = protection;
  const { client } = session;
  const org = session.org.login;
  const userId = session.user.id;
  const check = useRepoCheck<InventoryRow>();
  const { runQuick, runFull, stopFull } = check;
  // Your automations stay listed while every repository is checked, including ones in repositories the check skips.
  const [quickRows, setQuickRows] = useState<InventoryRow[]>([]);
  // Changes made here show right away, without asking GitHub for the whole list again.
  const [updates, setUpdates] = useState<ReadonlyMap<string, Automation>>(() => new Map());
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(() => new Set());
  // Automations created here, or found while creating, join the list as they are, without loading it again.
  const [added, setAdded] = useState<InventoryRow[]>([]);
  // Pages of GitHub's list of yours that have arrived, and what checking repositories directly has found.
  const [pages, setPages] = useState(0);
  const [direct, setDirect] = useState<DirectCheck>(NO_DIRECT_CHECK);
  // Starting over, with Reload list, starts the direct check over too.
  const [generation, setGeneration] = useState(0);

  const knownRepos = useMemo(() => new Map(repos.repos.map((repo) => [repoKey(repo.full_name), repo])), [repos.repos]);
  const eligibleRepos = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible), [repos.repos]);
  // The early check works through repositories as they load, without starting over each time more arrive or the
  // search changes.
  const reposRef = useRef({ eligible: eligibleRepos, loading: repos.status === 'loading' });
  const searchRef = useRef(search);
  useEffect(() => {
    reposRef.current = { eligible: eligibleRepos, loading: repos.status === 'loading' };
  }, [eligibleRepos, repos.status]);
  useEffect(() => {
    searchRef.current = search;
  }, [search]);

  const load = useCallback(() => {
    void runQuick((signal, progress) =>
      quickInventory(client, org, {
        signal,
        onRows: (rows, pagesLoaded) => {
          progress(rows);
          if (!signal.aborted) setPages(pagesLoaded);
        },
      }),
    );
  }, [client, org, runQuick]);

  useEffect(() => {
    load();
  }, [load]);

  // The direct check runs while GitHub's list of yours loads, stopping once it's complete, and after it fails.
  const listStatus = check.state.status;
  const checkingDirectly = listStatus === 'quick' || listStatus === 'error';
  useEffect(() => {
    if (!checkingDirectly) return;
    const controller = new AbortController();
    const { signal } = controller;
    const found: InventoryRow[] = [];
    let checked = 0;
    let failed = 0;
    let firstFailure: string | null = null;
    let stoppedBy: string | null = null;
    const order = new SearchFirstOrder<Repository>();
    let working = DIRECT_CHECK_FOREGROUND + BACKGROUND_CONNECTIONS;
    let startedAt = 0;
    // When recent checks finished, for the current pace.
    const recent: number[] = [];
    const pace = () => {
      const now = Date.now();
      while ((recent[0] ?? now) < now - PACE_WINDOW_MS) recent.shift();
      return recent.length / (Math.max(1_000, Math.min(PACE_WINDOW_MS, now - startedAt)) / 1000);
    };
    // The background branch protection check waits meanwhile, so this gets the connections and GitHub's request rate.
    let release: (() => void) | undefined;
    const work = async (background: boolean) => {
      try {
        while (!signal.aborted) {
          const repo = order.take(reposRef.current.eligible, searchRef.current);
          if (!repo) {
            if (!reposRef.current.loading) break;
            await sleep(1_000, signal);
            continue;
          }
          const row = await scanRepository(client, repo, { signal, background });
          if (signal.aborted) return;
          // A repository that couldn't be checked goes once more after the rest, and is reported if it fails again.
          if (row.error && order.retry(repo)) continue;
          order.finish(repo);
          checked += 1;
          recent.push(Date.now());
          if (row.error) {
            failed += 1;
            firstFailure ??= `${repo.full_name}: ${row.error}`;
          }
          const mine = createdBy(row, userId);
          if (mine) found.push(mine);
          setDirect({
            rows: [...found],
            checked,
            finished: false,
            startedAt,
            searchFirst: order.progress(),
            perSecond: pace(),
            failed,
            firstFailure,
            stoppedBy,
          });
        }
      } catch (error) {
        // Such as GitHub rejecting the token, which fails every repository alike, so it ends the check.
        if (!isAbortError(error)) stoppedBy ??= describeError(error, 'automations');
      } finally {
        working -= 1;
        if (working === 0) {
          release?.();
          if (!signal.aborted) {
            setDirect({
              rows: [...found],
              checked,
              finished: true,
              startedAt,
              searchFirst: null,
              perSecond: 0,
              failed,
              firstFailure,
              stoppedBy,
            });
          }
        }
      }
    };
    // A list that comes back within a few seconds needs no direct check. Otherwise, as many at once as the browser's
    // connections allow; the client's pacing keeps them within GitHub's limits.
    const timer = setTimeout(() => {
      startedAt = Date.now();
      release = holdProtection();
      for (let worker = 0; worker < DIRECT_CHECK_FOREGROUND + BACKGROUND_CONNECTIONS; worker += 1) {
        work(worker >= DIRECT_CHECK_FOREGROUND).catch(() => undefined);
      }
    }, EARLY_CHECK_AFTER_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
      release?.();
    };
  }, [checkingDirectly, generation, client, userId, holdProtection]);

  const refresh = () => {
    setQuickRows([]);
    setUpdates(new Map());
    setDeleted(new Set());
    setAdded([]);
    setPages(0);
    setDirect(NO_DIRECT_CHECK);
    setGeneration((value) => value + 1);
    load();
  };

  const applyUpdate = useCallback((automation: Automation) => {
    setUpdates((previous) => new Map(previous).set(automation.id, automation));
  }, []);

  const markDeleted = useCallback((ids: Iterable<string>) => {
    setDeleted((previous) => new Set([...previous, ...ids]));
  }, []);

  const addFound = useCallback((found: readonly InventoryItem[]) => {
    if (found.length === 0) return;
    setAdded((previous) => [...found.map(({ repo, automation }) => ({ repo, automations: [automation] })), ...previous]);
  }, []);

  const checkEveryRepository = () => {
    const state = check.state;
    // Your automations found so far stay listed, even if loading them hadn't finished.
    const full = state.status === 'full' || (state.status === 'ready' && state.mode === 'full');
    const quick = !full && 'rows' in state ? [...state.rows, ...direct.rows] : null;
    setQuickRows(quick ?? []);
    void runFull(eligibleRepos, (target, call) => scanRepository(client, target, call), quick);
  };

  const items = useMemo<ListedAutomation[]>(() => {
    const state = check.state;
    // Rows found so far show while your automations load, and stay if loading stops.
    const live = 'rows' in state ? state.rows : [];
    // While every repository is checked again, what was listed before stays until its repository has been checked.
    const rows = state.status === 'full' && state.back ? recheckingRows(live, state.back.rows) : live;
    // What was just created comes first, so its copy is the one listed.
    return flattenInventory(added, rows, quickRows, direct.rows)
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
  }, [added, check.state, quickRows, direct.rows, knownRepos, updates, deleted]);
  const scanErrors = check.state.status === 'ready' && check.state.mode === 'full' ? check.state.rows.filter((row) => row.error) : [];

  /**
   * Loads the list again as it's shown: your automations, or, once every repository has been checked, every repository
   * again, so a reload never quietly drops the shared automations others created.
   */
  const reload = () => {
    const state = check.state;
    if (!(state.status === 'ready' && state.mode === 'full')) {
      refresh();
      return;
    }
    // The list stays as it is while every repository is checked again: each repository's automations are replaced once
    // it has been checked, and Stop goes back to it. Yours in repositories the check skips stay, since only GitHub's
    // list of yours has them.
    const shown = items.map(({ automation, repo }) => ({ repo, automations: [automation] }));
    const checked = new Set(eligibleRepos.map((repo) => repoKey(repo.full_name)));
    setQuickRows(shown.filter((row) => !checked.has(repoKey(row.repo.full_name))));
    setUpdates(new Map());
    setAdded([]);
    setDirect(NO_DIRECT_CHECK);
    void runFull(eligibleRepos, (target, call) => scanRepository(client, target, call), {
      ...state,
      // Repositories that couldn't be checked stay listed as errors if Stop goes back.
      rows: [...shown, ...state.rows.filter((row) => row.error)],
    });
  };

  return {
    org,
    check,
    items,
    /** Whether the list has finished loading, so it holds every automation it's going to. */
    loaded: check.state.status === 'ready',
    /** While your automations load: when loading started, and how many pages of GitHub's list have arrived. */
    loading: check.state.status === 'quick' ? { since: check.state.startedAt, pages } : null,
    /** Checking repositories directly for yours, while GitHub's list of them loads or after it fails. */
    direct:
      checkingDirectly && direct.checked > 0
        ? {
            checked: direct.checked,
            total: eligibleRepos.length,
            finished: direct.finished,
            startedAt: direct.startedAt,
            searchFirst: direct.searchFirst,
            perSecond: direct.perSecond,
            failed: direct.failed,
            firstFailure: direct.firstFailure,
            stoppedBy: direct.stoppedBy,
            /** Repositories are still listing, so the total isn't known yet. */
            listing: repos.status === 'loading',
            /** Repositories that aren't eligible, so aren't checked: public, archived, disabled, or read-only for you. */
            skipped: repos.repos.length - eligibleRepos.length,
          }
        : null,
    scanErrors,
    eligibleCount: eligibleRepos.length,
    reposLoading: repos.status === 'loading',
    refresh,
    reload,
    /** Whether the list has every repository's automations, including shared ones others created. */
    everyRepository: check.state.status === 'ready' && check.state.mode === 'full',
    checkEveryRepository,
    stopFull,
    applyUpdate,
    markDeleted,
    addFound,
  };
}

export type AutomationInventory = ReturnType<typeof useAutomationInventory>;
