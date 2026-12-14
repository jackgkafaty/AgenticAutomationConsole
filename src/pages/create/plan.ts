import { GitHubApiError, type GitHubClient, isAbortError, isOutcomeUncertain, throwIfStopped } from '../../api/client';
import { describeError, isAuthenticationError, isConfigurationError } from '../../api/errors';
import { type CallOptions, createAutomation, listRepoAutomations, listUserAutomations } from '../../api/github';
import type { Automation, AutomationPayload, AutomationType, Repository } from '../../api/types';
import { COPILOT_CLOUD_AGENT, type CopilotBypassOptions, type CopilotBypassResult, setCopilotBypass } from '../../lib/copilotBypass';
import { type AutomationDraft, referencedAutomationIds } from '../../lib/draft';
import { plural } from '../../lib/format';
import type { InventoryItem } from '../../lib/inventory';
import type { JobItem, JobTask, TaskResult } from '../../state/useJobRunner';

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
 * Quick plan: the automations this organization's list already holds (`known`), or else one listing of every
 * automation the user created across all repositories, instead of one request per repository. Shared automations other
 * people created aren't in either unless every repository was checked, so each repository is checked again right
 * before anything is created (see createAutomationTask).
 */
export async function quickPlanCreate(
  client: GitHubClient,
  targets: readonly Repository[],
  draft: AutomationDraft,
  sourceRepo: string,
  options: CallOptions & { known?: readonly InventoryItem[] | null } = {},
): Promise<CreatePlanRow[]> {
  const { known, ...call } = options;
  const name = draft.name.trim();
  const existing = new Map<number, Automation[]>();
  const found = known
    ? known.map(({ automation, repo }) => ({ automation, repoId: repo.id }))
    : (await listUserAutomations(client, { ...call, type: draft.type })).map((automation) => ({
        automation,
        repoId: automation.repository?.id,
      }));
  for (const { automation, repoId } of found) {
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

const creatorOf = (automation: Automation) => {
  const id = automation.created_by?.id;
  return typeof id === 'number' ? id : null;
};

/**
 * One create request, preceded by a fresh read of this repository so nothing is ever duplicated, even after a quick
 * plan. Each task touches only its own repository, so tasks for different repositories can run in parallel.
 * `userId` is the signed-in user's, to point at an automation they created when a dropped connection leaves the
 * result unconfirmed. `onFound` receives each automation of theirs the task finds here, created or already there, so
 * the automation list can add it without loading again.
 */
export function createAutomationTask(
  client: GitHubClient,
  repo: Repository,
  payload: AutomationPayload,
  type: AutomationType,
  userId: number,
  bypass?: CopilotBypassOptions,
  onFound?: (automation: Automation) => void,
): JobTask {
  const owner = repo.owner.login;
  const name = repo.name;
  const automationName = payload.name ?? '';

  const findExisting = async (call: CallOptions) =>
    (await listRepoAutomations(client, owner, name, { ...call, type })).filter((automation) =>
      isSameAutomation(automation, automationName, type),
    );

  /** Creates the automation, leaving out any tools GitHub refuses in this repository. Returns what it left out. */
  const createAllowed = async (call: CallOptions) => {
    let tools = payload.tools ?? [];
    const leftOut: string[] = [];
    for (let attempt = 0; ; attempt += 1) {
      // Nothing is created after Stop.
      throwIfStopped(call.waitSignal ?? call.signal);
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

  /**
   * After a dropped connection, the create may still have landed, but nothing ties an automation to the request that
   * made it. So nothing is claimed, and nothing is sent again, since a second request could create a duplicate. The row
   * stays unconfirmed, and no bypass list changes, until someone checks the repository.
   */
  const reconcile = async (call: CallOptions): Promise<TaskResult> => {
    let existing: Automation[];
    try {
      existing = await findExisting(call);
    } catch (error) {
      if (isAbortError(error)) {
        return {
          status: 'uncertain',
          detail: 'The connection dropped, and the run was stopped before anything else was checked. Check this repository before retrying.',
        };
      }
      return UNCONFIRMED;
    }
    const [only] = existing;
    if (only && existing.length === 1 && creatorOf(only) === userId) {
      onFound?.(only);
      return {
        status: 'uncertain',
        detail:
          'The connection dropped, and an automation with this name that you created now exists here. It’s likely this one, but that couldn’t be confirmed, so no bypass list was changed. Check it before retrying.',
        resultId: only.id,
      };
    }
    if (existing.length > 0) {
      return {
        status: 'uncertain',
        detail: 'The connection dropped, and an automation with this name now exists here that can’t be tied to this request. Check this repository before retrying.',
      };
    }
    return UNCONFIRMED;
  };

  /** Once the automation exists, adds Copilot cloud agent to the bypass list of the repository's rulesets, if asked to. */
  const withBypass = async (result: TaskResult, call: CallOptions): Promise<TaskResult> => {
    if (!bypass || result.halt || (result.status !== 'succeeded' && result.status !== 'skipped')) return result;
    let outcome: CopilotBypassResult;
    try {
      outcome = await setCopilotBypass(client, repo, true, bypass, call);
    } catch (error) {
      // An automation this task created still has to be reported, even when the run stops here.
      if (result.status !== 'succeeded') throw error;
      outcome = {
        failed: true,
        detail: isAbortError(error)
          ? `The run was stopped before ${COPILOT_CLOUD_AGENT} was added to any bypass list.`
          : `Couldn’t change the bypass lists. ${describeError(error)}`,
      };
    }
    const status = outcome.failed ? 'failed' : outcome.needsReview ? 'uncertain' : result.status;
    return { ...result, status, detail: `${result.detail ?? ''} ${outcome.detail}`.trim() };
  };

  const create = async (call: CallOptions): Promise<TaskResult> => {
    try {
      const [existing] = await findExisting(call);
      if (existing) {
        if (creatorOf(existing) === userId) onFound?.(existing);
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
      onFound?.(created);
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
        status: outcome.failed ? 'failed' : outcome.needsReview ? 'uncertain' : 'skipped',
        detail: `The automation already exists here, so nothing was created. ${outcome.detail}`,
        resultId: existingId,
      };
    },
  };
}

/**
 * The repositories that have the automation once a deploy finishes: those it was created in or found in, and those that
 * already had it. Custom property values go to these. A result the connection left unconfirmed doesn't count.
 */
export function deployedRepositories(rows: readonly CreatePlanRow[], items: readonly JobItem[]): Repository[] {
  const results = new Map(items.map((item) => [item.key, item]));
  return rows
    .filter((row) => {
      if (row.action === 'exists') return true;
      if (row.action !== 'create') return false;
      const item = results.get(row.repo.full_name);
      return item !== undefined && item.status !== 'uncertain' && item.resultId !== undefined;
    })
    .map((row) => row.repo);
}
