import { useEffect, useRef, useState } from 'react';
import type { GitHubClient } from '../api/client';
import { listAutomationRuns } from '../api/github';
import type { AgentTask } from '../api/types';
import type { ListedAutomation } from '../lib/inventory';
import { isRunActive, latestRun } from '../lib/runState';

const FRESH_MS = 60_000;
// GitHub orders runs by when they last changed, which a run in progress doesn't, so the newest few are read to find it.
const RECENT_RUNS = 10;
const ACTIVE_RECHECK_MS = 20_000;
/** GitHub creates a run's task in the background, so a run started a moment ago can take a while to be listed. */
const EXPECT_RUN_MS = 3 * 60_000;

/** Each signed-in client's latest run per automation, so coming back to the list doesn't ask GitHub again at once. */
const caches = new WeakMap<GitHubClient, Map<string, { task: AgentTask | null; at: number }>>();

/** When a run was started from the console for each automation, until it shows up in the automation's runs. */
const expected = new WeakMap<GitHubClient, Map<string, number>>();

function cacheFor(client: GitHubClient) {
  let cache = caches.get(client);
  if (!cache) caches.set(client, (cache = new Map()));
  return cache;
}

function expectedFor(client: GitHubClient) {
  let starts = expected.get(client);
  if (!starts) expected.set(client, (starts = new Map()));
  return starts;
}

/**
 * Notes that a run of the automation just started, so the list asks for its runs again and keeps checking until
 * GitHub lists one still going.
 */
export function expectRun(client: GitHubClient, automationId: string): void {
  cacheFor(client).delete(automationId);
  expectedFor(client).set(automationId, Date.now());
}

/**
 * The run to show for each listed automation (one still going, or else the newest): null when it has never run,
 * undefined while unknown. Runs still going are checked again every 20 seconds until they finish. `refreshKey`
 * changes to ask again now.
 */
export function useLatestRuns(client: GitHubClient, items: readonly ListedAutomation[], refreshKey: number) {
  const [runs, setRuns] = useState<Record<string, AgentTask | null>>({});
  const current = useRef(items);
  const handledRefresh = useRef(0);
  const key = items.map((item) => item.automation.id).join(',');

  useEffect(() => {
    current.current = items;
  });

  useEffect(() => {
    const cache = cacheFor(client);
    const starts = expectedFor(client);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async (targets: readonly ListedAutomation[]) => {
      await Promise.allSettled(
        targets.map(async ({ repo, automation }) => {
          const runs = await listAutomationRuns(client, repo.owner.login, repo.name, automation.id, {
            perPage: RECENT_RUNS,
            signal: controller.signal,
            rateLimitRetries: 0,
            background: true,
          });
          const task = latestRun(runs);
          cache.set(automation.id, { task: task ?? null, at: Date.now() });
          const since = starts.get(automation.id);
          if (since !== undefined && (isRunActive(task?.state) || Date.now() - since > EXPECT_RUN_MS)) starts.delete(automation.id);
          if (!controller.signal.aborted) setRuns((previous) => ({ ...previous, [automation.id]: task ?? null }));
        }),
      );
      if (controller.signal.aborted) return;
      const going = current.current.filter(
        (item) => isRunActive(cache.get(item.automation.id)?.task?.state) || starts.has(item.automation.id),
      );
      if (going.length > 0) timer = setTimeout(() => void load(going), ACTIVE_RECHECK_MS);
    };
    const forced = refreshKey !== handledRefresh.current;
    void load(current.current.filter((item) => forced || (cache.get(item.automation.id)?.at ?? 0) < Date.now() - FRESH_MS)).then(() => {
      if (!controller.signal.aborted) handledRefresh.current = refreshKey;
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, key, refreshKey]);

  /** The latest run of one automation, from this page's answers or the client's cache. */
  return (automationId: string): AgentTask | null | undefined =>
    automationId in runs ? runs[automationId] : cacheFor(client).get(automationId)?.task;
}
