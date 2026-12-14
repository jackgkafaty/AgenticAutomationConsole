import { type GitHubClient, GitHubApiError, isAbortError, isOutcomeUncertain } from '../../api/client';
import { describeError, isAuthenticationError, isConfigurationError } from '../../api/errors';
import { type CallOptions, PROPERTY_VALUES_BATCH, setPropertyValues } from '../../api/github';
import type { PropertyAssignment, Repository } from '../../api/types';
import { rejectedRepository } from '../../lib/customProperties';
import type { JobTask, TaskResult } from '../../state/useJobRunner';

/** How many batch requests go to GitHub at once. The client's point budget paces them within its limits. */
export const PARALLEL_REQUESTS = 3;

/** One task per repository, so enough are in flight at once to fill every parallel request. */
export const VALUES_CONCURRENCY = PROPERTY_VALUES_BATCH * PARALLEL_REQUESTS;

export const ALREADY_SET = 'Already shows these values.';

interface Waiting {
  repo: Repository;
  call: CallOptions;
  resolve: (result: TaskResult) => void;
  reject: (error: unknown) => void;
}

/** GitHub refused the change for everyone, such as a missing scope or someone who isn't an owner. */
function refusedAccess(error: unknown): boolean {
  return error instanceof GitHubApiError && !error.fromCompanion && !error.isRateLimited && (error.status === 403 || error.status === 404);
}

/**
 * One task per repository whose values change, plus one that only records each repository already showing them.
 * Tasks that start together are sent as one request for up to 30 repositories, so the ledger shows every repository
 * while GitHub sees a thirtieth of the requests. A request is all or nothing: when GitHub names the repository it
 * rejected, that one fails and the rest are sent again. Setting a value twice changes nothing, so a request whose
 * outcome is unknown is simply sent again once.
 */
export function setValuesTasks(
  client: GitHubClient,
  org: string,
  change: readonly Repository[],
  unchanged: readonly Repository[],
  assignments: readonly PropertyAssignment[],
  onWritten: (repos: Repository[]) => void,
): JobTask[] {
  const queue: Waiting[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const settle = (batch: readonly Waiting[], result: TaskResult) => {
    for (const waiting of batch) waiting.resolve(result);
  };

  const send = async (batch: Waiting[]) => {
    let pending = batch;
    let resent = false;
    while (pending.length > 0) {
      const names = pending.map((waiting) => waiting.repo.name);
      try {
        await setPropertyValues(client, org, names, assignments, pending[0]?.call);
        onWritten(pending.map((waiting) => waiting.repo));
        settle(pending, { status: 'succeeded', detail: resent ? 'Set (sent again after a connection problem).' : 'Set.' });
        return;
      } catch (error) {
        if (isAbortError(error)) {
          for (const waiting of pending) waiting.reject(error);
          return;
        }
        if (isAuthenticationError(error)) return settle(pending, { status: 'failed', detail: describeError(error), halt: 'stop' });
        const rejected =
          error instanceof GitHubApiError && error.status === 422 ? rejectedRepository([error.message, ...error.details].join(' '), names) : null;
        if (rejected !== null) {
          const index = pending.findIndex((waiting) => waiting.repo.name === rejected);
          pending[index]?.resolve({ status: 'failed', detail: describeError(error, 'properties') });
          pending = pending.filter((_, position) => position !== index);
          continue;
        }
        if (isOutcomeUncertain(error) && !resent) {
          resent = true;
          continue;
        }
        if (isOutcomeUncertain(error)) {
          return settle(pending, {
            status: 'uncertain',
            detail: 'The connection dropped twice, so the change couldn’t be confirmed. Check this repository.',
          });
        }
        return settle(pending, {
          status: 'failed',
          detail: describeError(error, 'properties'),
          halt: refusedAccess(error) ? 'stop' : isConfigurationError(error) ? 'review' : undefined,
        });
      }
    }
  };

  const flush = () => {
    timer = null;
    while (queue.length > 0) void send(queue.splice(0, PROPERTY_VALUES_BATCH));
  };

  const enqueue = (waiting: Waiting) => {
    queue.push(waiting);
    if (queue.length >= PROPERTY_VALUES_BATCH) void send(queue.splice(0, PROPERTY_VALUES_BATCH));
    // The runner starts tasks one after another in the same turn, so waiting a tick gathers them into one request.
    if (queue.length > 0) timer ??= setTimeout(flush, 0);
  };

  const writes: JobTask[] = change.map((repo) => ({
    key: String(repo.id),
    label: repo.full_name,
    href: repo.html_url,
    run: (call) => new Promise<TaskResult>((resolve, reject) => enqueue({ repo, call, resolve, reject })),
  }));
  const recorded: JobTask[] = unchanged.map((repo) => ({
    key: String(repo.id),
    label: repo.full_name,
    href: repo.html_url,
    run: () => Promise.resolve({ status: 'skipped', detail: ALREADY_SET }),
  }));
  return [...writes, ...recorded];
}
