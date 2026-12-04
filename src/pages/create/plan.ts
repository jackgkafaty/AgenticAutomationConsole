import { type GitHubClient, isAbortError, isOutcomeUncertain } from '../../api/client';
import { describeError, isAuthenticationError, isConfigurationError } from '../../api/errors';
import {
  type CallOptions,
  createAutomation,
  getAutomation,
  listAvailableTools,
  listAvailableTriggers,
  listRepoAutomations,
} from '../../api/github';
import type { AutomationPayload, Repository } from '../../api/types';
import { type AutomationDraft, automationMatchesDraft, referencedAutomationIds } from '../../lib/draft';
import { isToolAvailable } from '../../lib/tools';
import { cleanTriggers } from '../../lib/triggers';
import type { JobTask, TaskResult } from '../../state/useJobRunner';

export type CreatePlanAction = 'create' | 'identical' | 'conflict' | 'blocked';

export interface CreatePlanRow {
  repo: Repository;
  action: CreatePlanAction;
  detail: string;
  existingId?: string;
}

/**
 * Read-only check of one repository before deploying. Never overwrites: an automation with the same name and type
 * is either identical (skip) or a conflict (skip and report).
 */
export async function planCreate(
  client: GitHubClient,
  repo: Repository,
  draft: AutomationDraft,
  options: CallOptions & { triggerTitle: (id: string) => string },
): Promise<CreatePlanRow> {
  const owner = repo.owner.login;
  const name = repo.name;
  const automationName = draft.name.trim();
  const blocked = (detail: string): CreatePlanRow => ({ repo, action: 'blocked', detail });
  try {
    const automations = await listRepoAutomations(client, owner, name, options);
    const sameName = automations.filter(
      (automation) => automation.name === automationName && (automation.type ?? 'personal') === draft.type,
    );
    for (const candidate of sameName) {
      const details = await getAutomation(client, owner, name, candidate.id, options);
      if (automationMatchesDraft(details, draft)) {
        return { repo, action: 'identical', detail: 'An identical automation already exists.', existingId: candidate.id };
      }
    }
    if (sameName[0]) {
      return {
        repo,
        action: 'conflict',
        detail: `A ${draft.type} automation with this name already exists with different settings. It won’t be changed or duplicated.`,
        existingId: sameName[0].id,
      };
    }

    const existingIds = new Set(automations.map((automation) => automation.id));
    const missingReferences = referencedAutomationIds(draft).filter((id) => !existingIds.has(id));
    if (missingReferences.length > 0) {
      return blocked(`These referenced automations aren’t in this repository: ${missingReferences.join(', ')}.`);
    }

    const triggerIds = Object.keys(cleanTriggers(draft.triggers));
    if (triggerIds.length > 0) {
      const available = await listAvailableTriggers(client, owner, name, options);
      const missing = triggerIds.filter((id) => !available.some((trigger) => trigger.id === id));
      if (missing.length > 0) {
        return blocked(`GitHub doesn’t offer these triggers here: ${missing.map(options.triggerTitle).join(', ')}.`);
      }
    }

    if (draft.tools.length > 0) {
      const catalog = await listAvailableTools(client, owner, name, options);
      const missing = draft.tools.filter((tool) => !isToolAvailable(catalog, tool));
      if (missing.length > 0) return blocked(`These tools aren’t available here: ${missing.join(', ')}.`);
    }

    return { repo, action: 'create', detail: 'Ready to create.' };
  } catch (error) {
    if (isAbortError(error)) throw error;
    return blocked(describeError(error, 'automations'));
  }
}

const UNCONFIRMED: TaskResult = {
  status: 'uncertain',
  detail: 'The connection dropped and the result couldn’t be confirmed. Check this repository before retrying.',
};

/** One create request. Ambiguous failures are reconciled with a fresh read before any retry, so nothing is duplicated. */
export function createAutomationTask(
  client: GitHubClient,
  repo: Repository,
  payload: AutomationPayload,
  type: AutomationDraft['type'],
): JobTask {
  const owner = repo.owner.login;
  const name = repo.name;

  const reconcile = async (call: CallOptions): Promise<TaskResult> => {
    let existing;
    try {
      const automations = await listRepoAutomations(client, owner, name, { ...call, type });
      existing = automations.find(
        (automation) => automation.name === payload.name && (automation.type ?? 'personal') === type,
      );
    } catch (error) {
      if (isAbortError(error)) throw error;
      return UNCONFIRMED;
    }
    if (existing) {
      return { status: 'succeeded', detail: 'Created (confirmed after a connection problem).', resultId: existing.id };
    }
    try {
      const created = await createAutomation(client, owner, name, payload, call);
      return { status: 'succeeded', detail: 'Created on the second attempt.', resultId: created.id };
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (isOutcomeUncertain(error)) return UNCONFIRMED;
      return { status: 'failed', detail: describeError(error, 'automations') };
    }
  };

  return {
    key: repo.full_name,
    label: repo.full_name,
    href: repo.html_url,
    run: async (call) => {
      try {
        const created = await createAutomation(client, owner, name, payload, call);
        return {
          status: 'succeeded',
          detail: created.enabled === false ? 'Created, turned off.' : 'Created and enabled.',
          resultId: created.id,
        };
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (isAuthenticationError(error)) return { status: 'failed', detail: describeError(error), halt: 'stop' };
        if (isConfigurationError(error)) {
          return { status: 'failed', detail: describeError(error, 'automations'), halt: 'review' };
        }
        if (isOutcomeUncertain(error)) return reconcile(call);
        return { status: 'failed', detail: describeError(error, 'automations') };
      }
    },
  };
}
