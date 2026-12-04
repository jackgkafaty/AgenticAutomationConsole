import { type GitHubClient, isAbortError, isOutcomeUncertain } from '../../api/client';
import { describeError, isAuthenticationError, isConfigurationError, isNotFound } from '../../api/errors';
import { type CallOptions, deleteAutomation, getAutomation, listRepoAutomations, listUserAutomations } from '../../api/github';
import type { Automation, AutomationType, Repository } from '../../api/types';
import { groupByRepository, inOrganization, repoKey } from '../../lib/inventory';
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

/** Repositories holding an automation with this exact name and type, from automations GitHub returned. */
export function matchRows(automations: readonly Automation[], org: string, target: DeleteTarget): DeletePlanRow[] {
  return groupByRepository(findExactMatches(automations, target), org).map((row) => classify(row.repo, row.automations, ''));
}

/** Quick search: one paginated request lists every automation the user created, so only repositories with a match return. */
export async function quickFindMatches(
  client: GitHubClient,
  org: string,
  target: DeleteTarget,
  options: CallOptions = {},
): Promise<DeletePlanRow[]> {
  return matchRows(await listUserAutomations(client, { ...options, type: target.type }), org, target);
}

export interface NameSuggestion {
  name: string;
  type: AutomationType;
  repositories: number;
}

/** Distinct names among the automations you created in the organization, most widely deployed first. */
export function nameSuggestions(automations: readonly Automation[], org: string): NameSuggestion[] {
  const entries = new Map<string, { name: string; type: AutomationType; repos: Set<string> }>();
  for (const automation of automations) {
    if (!inOrganization(automation, org) || !automation.repository) continue;
    const type = automation.type ?? 'personal';
    const key = `${type}:${automation.name}`;
    const entry = entries.get(key) ?? { name: automation.name, type, repos: new Set<string>() };
    entry.repos.add(repoKey(automation.repository.name));
    entries.set(key, entry);
  }
  return [...entries.values()]
    .map(({ name, type, repos }) => ({ name, type, repositories: repos.size }))
    .sort((a, b) => b.repositories - a.repositories || a.name.localeCompare(b.name));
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
