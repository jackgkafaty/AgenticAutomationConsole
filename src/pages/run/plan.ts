import { type GitHubClient, GitHubApiError, isAbortError, isOutcomeUncertain } from '../../api/client';
import { describeError, isAuthenticationError, isConfigurationError } from '../../api/errors';
import { runAutomation } from '../../api/github';
import type { Automation, Repository } from '../../api/types';
import type { JobTask } from '../../state/useJobRunner';

/** GitHub accepts up to this many characters of extra context for a manual run. */
export const CONTEXT_LIMIT = 10_000;

/** The usage limit applies to the whole period, so every later run in the batch would fail the same way. */
function isUsageLimit(error: unknown): boolean {
  return error instanceof GitHubApiError && !error.fromCompanion && error.status === 409;
}

/** Starts one selected automation once. A run is never retried, because a retry could start a second run. */
export function runAutomationTask(
  client: GitHubClient,
  repo: Repository,
  automation: Automation,
  context: string | undefined,
): JobTask {
  const id = automation.id;
  return {
    key: id,
    label: repo.full_name,
    subject: automation.name,
    href: repo.html_url,
    run: async (call) => {
      try {
        const run = await runAutomation(client, repo.owner.login, repo.name, id, context, call);
        return {
          status: 'succeeded',
          detail: 'GitHub accepted the run and creates its task in the background.',
          resultId: run.task_id,
        };
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (isAuthenticationError(error)) return { status: 'failed', detail: describeError(error), halt: 'stop' };
        if (isUsageLimit(error)) {
          return {
            status: 'failed',
            detail: 'GitHub’s automation usage limit is reached for this period, so no more runs can start until it resets.',
            halt: 'stop',
          };
        }
        if (isConfigurationError(error)) return { status: 'failed', detail: describeError(error, 'automations'), halt: 'review' };
        if (isOutcomeUncertain(error)) {
          return {
            status: 'uncertain',
            detail: 'The connection dropped, so it’s unknown whether the run started. Check the automation’s tasks before running it again.',
          };
        }
        return { status: 'failed', detail: describeError(error, 'automations') };
      }
    },
  };
}
