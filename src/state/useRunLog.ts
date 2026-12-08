import { useEffect, useState } from 'react';
import { getSessionEvents } from '../api/agentSessions';
import { GitHubApiError, type GitHubClient, isAbortError } from '../api/client';
import { describeError } from '../api/errors';
import { getAgentTask, listAutomationRuns } from '../api/github';
import type { AgentSession, AgentTask, AgentTaskDetail } from '../api/types';
import { appendEvents, EMPTY_RUN_LOG, type RunLog } from '../lib/runLog';
import { byNewest, isRunActive } from '../lib/runState';

const EVENTS_EVERY_MS = 3_000;
const TASK_EVERY_MS = 10_000;
/** GitHub creates a run's task in the background, so a run started a moment ago can take a while to appear. */
const WAIT_FOR_TASK_MS = 3 * 60_000;

export interface RunView {
  taskId: string;
  task?: AgentTaskDetail;
  /** The session the log comes from: the run's newest. */
  session?: AgentSession;
  log: RunLog;
  /** The activity has been read at least once, so an empty log means there's none yet. */
  logRead: boolean;
  /** GitHub hasn't created the run's task yet. */
  waiting: boolean;
  /** Why the run itself couldn't be read. */
  error?: string;
  /** Why its activity couldn't be read. Kept until the activity reads again, whatever happens to the run. */
  logError?: string;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

const newestSession = (task: AgentTaskDetail | undefined): AgentSession | undefined => byNewest(task?.sessions ?? [])[0];

/** Answers that asking again won't change: the token was refused, or the run is gone. A rate limit passes. */
const isFinal = (error: unknown) =>
  error instanceof GitHubApiError && !error.isRateLimited && [401, 403, 404].includes(error.status);

/** An automation's recent runs, newest first, for choosing which one to watch. */
export function useAutomationRuns(client: GitHubClient, owner: string, repo: string, automationId: string, refreshKey: number) {
  const [state, setState] = useState<{ key: string; runs?: AgentTask[]; error?: string }>({ key: '' });
  const key = `${owner}/${repo}/${automationId}/${refreshKey}`;
  useEffect(() => {
    const controller = new AbortController();
    listAutomationRuns(client, owner, repo, automationId, { perPage: 20, signal: controller.signal })
      .then((runs) => setState({ key, runs: byNewest(runs) }))
      .catch((error: unknown) => {
        if (!isAbortError(error)) setState({ key, error: describeError(error, 'automations') });
      });
    return () => controller.abort();
  }, [client, owner, repo, automationId, key]);
  return state.key === key ? state : { key, runs: undefined, error: undefined };
}

/**
 * Follows one run: its task every 10 seconds and its log every 3 seconds while GitHub works on it, reading only the
 * events after the last one already shown. Once the run ends it reads the log once more and stops. A new `attempt`
 * starts over.
 */
export function useRunLog(
  client: GitHubClient,
  owner: string,
  repo: string,
  taskId: string | undefined,
  attempt = 0,
): RunView | undefined {
  const [view, setView] = useState<RunView>();

  useEffect(() => {
    if (!taskId) return;
    const controller = new AbortController();
    const { signal } = controller;
    let current: RunView = { taskId, log: EMPTY_RUN_LOG, logRead: false, waiting: false };
    const publish = (patch: Partial<RunView>) => {
      current = { ...current, ...patch };
      if (!signal.aborted) setView(current);
    };

    void (async () => {
      const started = Date.now();
      let nextTaskRead = 0;
      let readsAfterEnd = 0;
      // Where the log continues: the session it comes from and the last event read from it. A run that gets another
      // session, such as after a reply on its pull request, carries on in the same timeline.
      let cursor: { session: string; after?: string } | undefined;
      let logRefused = false;
      while (!signal.aborted) {
        if (Date.now() >= nextTaskRead) {
          nextTaskRead = Date.now() + TASK_EVERY_MS;
          try {
            const task = await getAgentTask(client, owner, repo, taskId, { signal, rateLimitRetries: 0 });
            publish({ task, session: newestSession(task), waiting: false, error: undefined });
          } catch (error) {
            if (signal.aborted || isAbortError(error)) return;
            const notYet = error instanceof GitHubApiError && error.status === 404 && !current.task;
            if (notYet && Date.now() - started < WAIT_FOR_TASK_MS) {
              publish({ waiting: true });
              nextTaskRead = 0;
            } else {
              publish({ waiting: false, error: notYet ? 'GitHub hasn’t created this run. It may have been skipped.' : describeError(error) });
              // Anything else, such as a dropped connection, is asked again on the next read.
              if (notYet || isFinal(error)) return;
            }
          }
        }
        const session = current.session;
        if (session && !logRefused) {
          const at = cursor?.session === session.id ? cursor : { session: session.id };
          cursor = at;
          try {
            for (;;) {
              const page = await getSessionEvents(client, session.id, at.after, signal);
              at.after = page.events.at(-1)?.id ?? at.after;
              publish({ log: appendEvents(current.log, page.events), logRead: true, logError: undefined });
              if (!page.more || signal.aborted) break;
            }
          } catch (error) {
            if (signal.aborted || isAbortError(error)) return;
            publish({ logError: describeError(error), logRead: true });
            // A token the Copilot API refuses stays refused; the run's state still updates.
            logRefused = error instanceof GitHubApiError && (error.status === 401 || error.status === 403);
          }
        }
        if (current.task && !isRunActive(current.task.state)) {
          // The last events can land just after the state changes, so the log is read once more before stopping.
          readsAfterEnd += 1;
          if (readsAfterEnd > 1) return;
          nextTaskRead = Infinity;
        }
        await sleep(EVENTS_EVERY_MS, signal);
      }
    })();
    return () => controller.abort();
  }, [client, owner, repo, taskId, attempt]);

  return view?.taskId === taskId ? view : undefined;
}
