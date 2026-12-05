import { type GitHubClient, isAbortError, isOutcomeUncertain } from '../../api/client';
import { describeError, isAuthenticationError, isConfigurationError, isNotFound } from '../../api/errors';
import { deleteAutomation, getAutomation } from '../../api/github';
import type { Automation, AutomationType, Repository } from '../../api/types';
import { automationType, type InventoryItem } from '../../lib/inventory';
import type { JobTask, TaskResult } from '../../state/useJobRunner';

/** The result detail for an automation that no longer exists, so the page can drop it from the list. */
export const ALREADY_DELETED = 'Already deleted.';

/** Selected automations that share a name and type, such as one automation deployed to many repositories. */
export interface ReviewGroup {
  key: string;
  name: string;
  type: AutomationType;
  count: number;
  /** Repository full names, sorted. */
  repositories: string[];
}

/** Groups the selection by name and type so the review shows what's going in a few lines, even for hundreds. */
export function groupForReview(items: readonly InventoryItem[]): ReviewGroup[] {
  const groups = new Map<string, { name: string; type: AutomationType; count: number; repositories: Set<string> }>();
  for (const { automation, repo } of items) {
    const type = automationType(automation);
    const key = `${type}:${automation.name}`;
    const group = groups.get(key) ?? { name: automation.name, type, count: 0, repositories: new Set<string>() };
    group.count += 1;
    group.repositories.add(repo.full_name);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({ key, ...group, repositories: [...group.repositories].sort((a, b) => a.localeCompare(b)) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type));
}

/** How an automation changed after it was selected, if it did in a way that means it shouldn't be deleted. */
function changeSinceSelection(selected: Automation, current: Automation): string | null {
  if (current.name !== selected.name) return `Renamed to “${current.name}”`;
  if (selected.type && current.type && current.type !== selected.type) return `Changed to ${current.type}`;
  return null;
}

const UNCONFIRMED: TaskResult = {
  status: 'uncertain',
  detail: 'The connection dropped and the deletion couldn’t be confirmed. Check this repository.',
};

/** Deletes one selected automation by ID, after confirming it's still the automation that was selected. */
export function deleteAutomationTask(client: GitHubClient, repo: Repository, automation: Automation): JobTask {
  const owner = repo.owner.login;
  const name = repo.name;
  const id = automation.id;

  return {
    key: id,
    label: repo.full_name,
    subject: automation.name,
    href: repo.html_url,
    run: async (call) => {
      try {
        const current = await getAutomation(client, owner, name, id, call);
        const change = changeSinceSelection(automation, current);
        if (change) return { status: 'skipped', detail: `${change} since you selected it, so it wasn’t deleted.`, resultId: id };
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (isNotFound(error)) return { status: 'skipped', detail: ALREADY_DELETED, resultId: id };
        if (isAuthenticationError(error)) return { status: 'failed', detail: describeError(error), halt: 'stop' };
        return { status: 'failed', detail: `Couldn’t confirm it before deleting. ${describeError(error, 'automations')}`, resultId: id };
      }

      try {
        await deleteAutomation(client, owner, name, id, call);
        return { status: 'succeeded', detail: 'Deleted.', resultId: id };
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (isNotFound(error)) return { status: 'skipped', detail: ALREADY_DELETED, resultId: id };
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
