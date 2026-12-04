import { type GitHubClient, isAbortError, isOutcomeUncertain } from '../../api/client';
import { describeError, isAuthenticationError, isConfigurationError, isNotFound } from '../../api/errors';
import { type CallOptions, deleteAutomation, getAutomation, listRepoAutomations, listUserAutomations } from '../../api/github';
import type { Automation, AutomationType, Repository } from '../../api/types';
import type { JobTask, TaskResult } from '../../state/useJobRunner';

export type DeletePlanAction = 'delete' | 'none' | 'ambiguous' | 'blocked';

export interface DeletePlanRow {
  repo: Repository;
  action: DeletePlanAction;
  detail: string;
  automation?: Automation;
}

export interface DeleteTarget {
  name: string;
  type: AutomationType;
}

/** Finds automations whose name matches exactly (case-sensitive) and whose type matches. */
export function findExactMatches(automations: readonly Automation[], target: DeleteTarget): Automation[] {
  return automations.filter(
    (automation) => automation.name === target.name && (automation.type ?? 'personal') === target.type,
  );
}

function classify(repo: Repository, matches: Automation[], noMatchDetail: string): DeletePlanRow {
  const [match] = matches;
  if (!match) return { repo, action: 'none', detail: noMatchDetail };
  if (matches.length > 1) {
    return {
      repo,
      action: 'ambiguous',
      detail: `${matches.length} automations share this name, so none are deleted here. Remove the extras individually.`,
    };
  }
  return {
    repo,
    action: 'delete',
    detail: match.enabled === false ? 'Exact match, currently turned off.' : 'Exact match, currently enabled.',
    automation: match,
  };
}

/** Quick search: one paginated request lists every automation the user created, across all repositories. */
export async function quickFindForDelete(
  client: GitHubClient,
  targets: readonly Repository[],
  target: DeleteTarget,
  options: CallOptions = {},
): Promise<DeletePlanRow[]> {
  const byRepo = new Map<number, Automation[]>();
  for (const automation of findExactMatches(await listUserAutomations(client, { ...options, type: target.type }), target)) {
    const repoId = automation.repository?.id;
    if (repoId !== undefined) byRepo.set(repoId, [...(byRepo.get(repoId) ?? []), automation]);
  }
  return targets.map((repo) =>
    classify(repo, byRepo.get(repo.id) ?? [], 'None of your automations here has this exact name.'),
  );
}

/** Full search for one repository, including shared automations other people created. */
export async function planDelete(
  client: GitHubClient,
  repo: Repository,
  target: DeleteTarget,
  options: CallOptions,
): Promise<DeletePlanRow> {
  try {
    const automations = await listRepoAutomations(client, repo.owner.login, repo.name, { ...options, type: target.type });
    return classify(repo, findExactMatches(automations, target), 'No automation with this exact name and type.');
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { repo, action: 'blocked', detail: describeError(error, 'automations') };
  }
}

const UNCONFIRMED: TaskResult = {
  status: 'uncertain',
  detail: 'The connection dropped and the deletion couldn’t be confirmed. Check this repository.',
};

/** Deletes one reviewed automation by ID after confirming it still has the reviewed name and type. */
export function deleteAutomationTask(
  client: GitHubClient,
  repo: Repository,
  automation: Automation,
  target: DeleteTarget,
): JobTask {
  const owner = repo.owner.login;
  const name = repo.name;
  const id = automation.id;

  return {
    key: repo.full_name,
    label: repo.full_name,
    href: repo.html_url,
    run: async (call) => {
      try {
        const current = await getAutomation(client, owner, name, id, call);
        if (current.name !== target.name || (current.type ?? 'personal') !== target.type) {
          return { status: 'skipped', detail: `Changed since review (now “${current.name}”), so it wasn’t deleted.`, resultId: id };
        }
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (isNotFound(error)) return { status: 'skipped', detail: 'Already deleted.', resultId: id };
        if (isAuthenticationError(error)) return { status: 'failed', detail: describeError(error), halt: 'stop' };
        return { status: 'failed', detail: `Couldn’t confirm it before deleting. ${describeError(error, 'automations')}`, resultId: id };
      }

      try {
        await deleteAutomation(client, owner, name, id, call);
        return { status: 'succeeded', detail: 'Deleted.', resultId: id };
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (isNotFound(error)) return { status: 'skipped', detail: 'Already deleted.', resultId: id };
        if (isAuthenticationError(error)) return { status: 'failed', detail: describeError(error), halt: 'stop' };
        if (isConfigurationError(error)) {
          return { status: 'failed', detail: describeError(error, 'automations'), halt: 'review', resultId: id };
        }
        if (!isOutcomeUncertain(error)) return { status: 'failed', detail: describeError(error, 'automations'), resultId: id };
      }

      // The request may have reached GitHub. Read before retrying so the outcome is known.
      try {
        await getAutomation(client, owner, name, id, call);
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (isNotFound(error)) return { status: 'succeeded', detail: 'Deleted (confirmed after a connection problem).', resultId: id };
        return { ...UNCONFIRMED, resultId: id };
      }
      try {
        await deleteAutomation(client, owner, name, id, call);
        return { status: 'succeeded', detail: 'Deleted on the second attempt.', resultId: id };
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (isNotFound(error)) return { status: 'succeeded', detail: 'Deleted.', resultId: id };
        if (isOutcomeUncertain(error)) return { ...UNCONFIRMED, resultId: id };
        return { status: 'failed', detail: describeError(error, 'automations'), resultId: id };
      }
    },
  };
}
