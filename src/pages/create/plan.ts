import { GitHubApiError, type GitHubClient, isAbortError, isOutcomeUncertain } from '../../api/client';
import { describeError, isAuthenticationError, isConfigurationError } from '../../api/errors';
import { type CallOptions, createAutomation, listRepoAutomations, listUserAutomations } from '../../api/github';
import type { Automation, AutomationPayload, AutomationType, Repository } from '../../api/types';
import { type CopilotBypassOptions, setCopilotBypass } from '../../lib/copilotBypass';
import { type AutomationDraft, referencedAutomationIds } from '../../lib/draft';
import { plural } from '../../lib/format';
import type { JobTask, TaskResult } from '../../state/useJobRunner';

export type CreatePlanAction = 'create' | 'exists' | 'blocked';

/**
 * Tools GitHub refused for one repository, as named in its error. For example, security alert read tools where
 * alerts aren't enabled: `tools ["github/list_dependabot_alerts"]: bad request: security alert read tools are not
 * enabled for this repository`.
 */
export function refusedTools(error: unknown): string[] {
  if (!(error instanceof GitHubApiError)) return [];
  const text = [error.message, ...error.details].join(' ');
  if (!/not (?:enabled|available|allowed)/i.test(text)) return [];
  const list = /tools\s*\[([^\]]*)\]/i.exec(text)?.[1] ?? '';
  return [...list.matchAll(/"([^"]+)"/g)].flatMap((match) => (match[1] ? [match[1]] : []));
}

function createdDetail(enabled: boolean | undefined, leftOut: readonly string[]): string {
  const state = enabled === false ? 'Created, turned off.' : 'Created and enabled.';
  if (leftOut.length === 0) return state;
  return `${state} Left out ${plural(leftOut.length, 'tool')} this repository doesn’t allow: ${leftOut.join(', ')}.`;
}

export interface CreatePlanRow {
  repo: Repository;
  action: CreatePlanAction;
  detail: string;
  existingId?: string;
}

function isSameAutomation(automation: Automation, name: string, type: AutomationType): boolean {
  return automation.name === name && (automation.type ?? 'personal') === type;
}

function existsRow(repo: Repository, type: AutomationType, matches: Automation[]): CreatePlanRow {
  return {
    repo,
    action: 'exists',
    existingId: matches[0]?.id,
    detail:
      matches.length > 1
        ? `${matches.length} ${type} automations with this name already exist here. Nothing will be created.`
        : `A ${type} automation with this name already exists here. It won’t be changed or duplicated.`,
  };
}

/** Automation IDs are unique to one repository, so triggers that reference them can't be copied elsewhere. */
function localBlock(repo: Repository, draft: AutomationDraft, sourceRepo: string): CreatePlanRow | null {
  if (referencedAutomationIds(draft).length === 0 || repo.full_name === sourceRepo) return null;
  return { repo, action: 'blocked', detail: `Its triggers reference automations that exist only in ${sourceRepo}.` };
}

/**
 * Quick plan: one paginated request lists every automation the user created across all repositories, instead of
 * one request per repository. Shared automations other people created aren't visible here, so each repository is
 * checked again right before anything is created (see createAutomationTask).
 */
export async function quickPlanCreate(
  client: GitHubClient,
  targets: readonly Repository[],
  draft: AutomationDraft,
  sourceRepo: string,
  options: CallOptions = {},
): Promise<CreatePlanRow[]> {
  const name = draft.name.trim();
  const existing = new Map<number, Automation[]>();
  for (const automation of await listUserAutomations(client, { ...options, type: draft.type })) {
    const repoId = automation.repository?.id;
    if (repoId === undefined || !isSameAutomation(automation, name, draft.type)) continue;
    existing.set(repoId, [...(existing.get(repoId) ?? []), automation]);
  }
  return targets.map((repo) => {
    const blocked = localBlock(repo, draft, sourceRepo);
    if (blocked) return blocked;
    const matches = existing.get(repo.id);
    if (matches) return existsRow(repo, draft.type, matches);
    return { repo, action: 'create', detail: 'Ready. Checked again right before creating.' };
  });
}

/** Full check for one repository: sees shared automations anyone created. One request per repository. */
export async function checkRepositoryForCreate(
  client: GitHubClient,
  repo: Repository,
  draft: AutomationDraft,
  sourceRepo: string,
  options: CallOptions = {},
): Promise<CreatePlanRow> {
  const blocked = localBlock(repo, draft, sourceRepo);
  if (blocked) return blocked;
  try {
    const automations = await listRepoAutomations(client, repo.owner.login, repo.name, { ...options, type: draft.type });
    const matches = automations.filter((automation) => isSameAutomation(automation, draft.name.trim(), draft.type));
    if (matches.length > 0) return existsRow(repo, draft.type, matches);
    return { repo, action: 'create', detail: 'Ready. No automation with this name exists here.' };
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { repo, action: 'blocked', detail: describeError(error, 'automations') };
  }
}

const UNCONFIRMED: TaskResult = {
  status: 'uncertain',
  detail: 'The connection dropped and the result couldn’t be confirmed. Check this repository before retrying.',
};

/**
 * One create request, preceded by a fresh read of this repository so nothing is ever duplicated, even after a quick
 * plan. Each task touches only its own repository, so tasks for different repositories can run in parallel.
 */
export function createAutomationTask(
  client: GitHubClient,
  repo: Repository,
  payload: AutomationPayload,
  type: AutomationType,
  bypass?: CopilotBypassOptions,
): JobTask {
  const owner = repo.owner.login;
  const name = repo.name;
  const automationName = payload.name ?? '';

  const findExisting = async (call: CallOptions) =>
    (await listRepoAutomations(client, owner, name, { ...call, type })).find((automation) =>
      isSameAutomation(automation, automationName, type),
    );

  /** Creates the automation, leaving out any tools GitHub refuses in this repository. Returns what it left out. */
  const createAllowed = async (call: CallOptions) => {
    let tools = payload.tools ?? [];
    const leftOut: string[] = [];
    for (let attempt = 0; ; attempt += 1) {
      try {
        const created = await createAutomation(client, owner, name, leftOut.length > 0 ? { ...payload, tools } : payload, call);
        return { created, leftOut };
      } catch (error) {
        const refused = refusedTools(error).filter((tool) => tools.includes(tool));
        // GitHub refused the request, so nothing was written and trying again can't create a duplicate.
        if (refused.length === 0 || attempt >= 2) throw error;
        leftOut.push(...refused);
        tools = tools.filter((tool) => !refused.includes(tool));
      }
    }
  };

  const reconcile = async (call: CallOptions): Promise<TaskResult> => {
    let existing;
    try {
      existing = await findExisting(call);
    } catch (error) {
      if (isAbortError(error)) throw error;
      return UNCONFIRMED;
    }
    if (existing) {
      return { status: 'succeeded', detail: 'Created (confirmed after a connection problem).', resultId: existing.id };
    }
    try {
      const { created, leftOut } = await createAllowed(call);
      return { status: 'succeeded', detail: `${createdDetail(created.enabled, leftOut)} It took a second attempt.`, resultId: created.id };
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (isOutcomeUncertain(error)) return UNCONFIRMED;
      return { status: 'failed', detail: describeError(error, 'automations') };
    }
  };

  /** Once the automation exists, adds Copilot cloud agent to the bypass list of the repository's rulesets, if asked to. */
  const withBypass = async (result: TaskResult, call: CallOptions): Promise<TaskResult> => {
    if (!bypass || result.halt || (result.status !== 'succeeded' && result.status !== 'skipped')) return result;
    const outcome = await setCopilotBypass(client, repo, true, bypass, call);
    return { ...result, status: outcome.failed ? 'failed' : result.status, detail: `${result.detail ?? ''} ${outcome.detail}`.trim() };
  };

  const create = async (call: CallOptions): Promise<TaskResult> => {
    try {
      const existing = await findExisting(call);
      if (existing) {
        return {
          status: 'skipped',
          detail: 'An automation with this name already exists here, so nothing was created.',
          resultId: existing.id,
        };
      }
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (isAuthenticationError(error)) return { status: 'failed', detail: describeError(error), halt: 'stop' };
      return { status: 'failed', detail: `Couldn’t check this repository first. ${describeError(error, 'automations')}` };
    }

    try {
      const { created, leftOut } = await createAllowed(call);
      return { status: 'succeeded', detail: createdDetail(created.enabled, leftOut), resultId: created.id };
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (isAuthenticationError(error)) return { status: 'failed', detail: describeError(error), halt: 'stop' };
      if (isConfigurationError(error)) {
        return { status: 'failed', detail: describeError(error, 'automations'), halt: 'review' };
      }
      if (isOutcomeUncertain(error)) return reconcile(call);
      return { status: 'failed', detail: describeError(error, 'automations') };
    }
  };

  return {
    key: repo.full_name,
    label: repo.full_name,
    href: repo.html_url,
    run: async (call) => withBypass(await create(call), call),
  };
}

/** For a repository that already has the automation: only adds Copilot cloud agent to the rulesets' bypass list. */
export function copilotBypassTask(
  client: GitHubClient,
  repo: Repository,
  existingId: string | undefined,
  bypass: CopilotBypassOptions,
): JobTask {
  return {
    key: repo.full_name,
    label: repo.full_name,
    href: repo.html_url,
    run: async (call) => {
      const outcome = await setCopilotBypass(client, repo, true, bypass, call);
      return {
        status: outcome.failed ? 'failed' : 'skipped',
        detail: `The automation already exists here, so nothing was created. ${outcome.detail}`,
        resultId: existingId,
      };
    },
  };
}
