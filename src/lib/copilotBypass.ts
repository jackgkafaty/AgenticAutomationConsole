import { type GitHubClient, isAbortError, isOutcomeUncertain } from '../api/client';
import { describeError } from '../api/errors';
import {
  type CallOptions,
  COPILOT_BRANCH_PROBE,
  getRuleset,
  listBranchRules,
  type RulesetScope,
  setRulesetBypassActors,
} from '../api/github';
import type { BypassActor, Repository } from '../api/types';
import { plural } from './format';

/** The GitHub App the Copilot cloud agent works as: "Copilot SWE Agent" (copilot-swe-agent). */
export const COPILOT_CLOUD_AGENT_APP_ID = 1143301;

const COPILOT_BYPASS: BypassActor = {
  actor_type: 'Integration',
  actor_id: COPILOT_CLOUD_AGENT_APP_ID,
  bypass_mode: 'always',
};

export type RulesetOutcome =
  | { name: string; result: 'added' | 'already' }
  | { name: string; result: 'failed'; reason: string };

export interface CopilotBypassOptions {
  /** Also change organization rulesets, which cover every repository they target. */
  includeOrganization: boolean;
  /** Also change enterprise rulesets, which can cover repositories across the enterprise's organizations. */
  includeEnterprise: boolean;
  /** Shared by every repository in one deploy, so each organization or enterprise ruleset changes once. */
  sharedUpdates: Map<string, Promise<RulesetOutcome>>;
}

export function newCopilotBypassOptions(scope: { organization: boolean; enterprise: boolean }): CopilotBypassOptions {
  return { includeOrganization: scope.organization, includeEnterprise: scope.enterprise, sharedUpdates: new Map() };
}

function canBypass(actors: readonly BypassActor[]): boolean {
  return actors.some((actor) => actor.actor_type === 'Integration' && actor.actor_id === COPILOT_CLOUD_AGENT_APP_ID);
}

/** Adds Copilot to one ruleset's bypass list. It writes only after reading the whole list, so no one else is dropped. */
async function allowOnRuleset(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  call: CallOptions,
): Promise<RulesetOutcome> {
  let ruleset;
  try {
    ruleset = await getRuleset(client, scope, id, call);
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { name: `ruleset ${id}`, result: 'failed', reason: describeError(error) };
  }
  const actors = ruleset.bypass_actors;
  if (!actors) {
    return {
      name: ruleset.name,
      result: 'failed',
      reason: 'its bypass list is only visible with admin access, so it wasn’t changed.',
    };
  }
  if (canBypass(actors)) return { name: ruleset.name, result: 'already' };

  const next = [
    ...actors.map(({ actor_id, actor_type, bypass_mode }) => ({ actor_id, actor_type, ...(bypass_mode ? { bypass_mode } : {}) })),
    COPILOT_BYPASS,
  ];
  try {
    await setRulesetBypassActors(client, scope, id, next, call);
    return { name: ruleset.name, result: 'added' };
  } catch (error) {
    if (isAbortError(error)) throw error;
    if (isOutcomeUncertain(error)) {
      // Setting the same list twice is harmless, but read first so the result is reported accurately.
      try {
        const current = await getRuleset(client, scope, id, call);
        if (current.bypass_actors && canBypass(current.bypass_actors)) return { name: ruleset.name, result: 'added' };
      } catch (readError) {
        if (isAbortError(readError)) throw readError;
      }
    }
    return { name: ruleset.name, result: 'failed', reason: describeError(error) };
  }
}

const listFormat = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const quoted = (outcomes: readonly RulesetOutcome[]) => listFormat.format(outcomes.map((outcome) => `“${outcome.name}”`));

export interface CopilotBypassResult {
  failed: boolean;
  detail: string;
}

/**
 * Lets the Copilot cloud agent bypass the rulesets that apply to its copilot/ branches in one repository. Organization
 * and enterprise rulesets change only when asked. Classic branch protection has no bypass list Copilot can join.
 */
export async function allowCopilotToBypass(
  client: GitHubClient,
  repo: Repository,
  options: CopilotBypassOptions,
  call: CallOptions,
): Promise<CopilotBypassResult> {
  const owner = repo.owner.login;
  let rules;
  try {
    rules = await listBranchRules(client, owner, repo.name, COPILOT_BRANCH_PROBE, call);
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { failed: true, detail: `Couldn’t read the rules for Copilot’s branches. ${describeError(error)}` };
  }

  const rulesets = new Map<number, { type?: string; source?: string }>();
  for (const rule of rules) {
    if (rule.ruleset_id !== undefined && !rulesets.has(rule.ruleset_id)) {
      rulesets.set(rule.ruleset_id, { type: rule.ruleset_source_type, source: rule.ruleset_source });
    }
  }
  if (rulesets.size === 0) return { failed: false, detail: 'No rulesets apply to Copilot’s branches.' };

  const outcomes: RulesetOutcome[] = [];
  let organizationSkipped = 0;
  let enterpriseSkipped = 0;
  // Organization and enterprise rulesets cover many repositories, so each one changes once per run.
  const shared = (key: string, scope: RulesetScope, id: number) => {
    let pending = options.sharedUpdates.get(key);
    if (!pending) {
      pending = allowOnRuleset(client, scope, id, call);
      options.sharedUpdates.set(key, pending);
    }
    return pending;
  };
  for (const [id, { type, source }] of rulesets) {
    if (type === 'Repository') {
      outcomes.push(await allowOnRuleset(client, { kind: 'repository', owner, repo: repo.name }, id, call));
    } else if (type === 'Organization') {
      if (options.includeOrganization) outcomes.push(await shared(`organization:${id}`, { kind: 'organization', org: source || owner }, id));
      else organizationSkipped += 1;
    } else if (type === 'Enterprise' && options.includeEnterprise && source) {
      outcomes.push(await shared(`enterprise:${id}`, { kind: 'enterprise', enterprise: source }, id));
    } else {
      enterpriseSkipped += 1;
    }
  }

  const added = outcomes.filter((outcome) => outcome.result === 'added');
  const already = outcomes.filter((outcome) => outcome.result === 'already');
  const failed = outcomes.flatMap((outcome) => (outcome.result === 'failed' ? [outcome] : []));
  const parts: string[] = [];
  if (added.length > 0) parts.push(`Copilot added to the bypass list of ${quoted(added)}.`);
  if (already.length > 0) parts.push(`Copilot could already bypass ${quoted(already)}.`);
  for (const outcome of failed) parts.push(`Couldn’t change “${outcome.name}”: ${outcome.reason}`);
  if (organizationSkipped > 0) {
    parts.push(
      `${plural(organizationSkipped, 'organization ruleset')} also ${organizationSkipped === 1 ? 'applies and wasn’t' : 'apply and weren’t'} changed.`,
    );
  }
  if (enterpriseSkipped > 0) {
    parts.push(
      `${plural(enterpriseSkipped, 'enterprise ruleset')} also ${enterpriseSkipped === 1 ? 'applies and wasn’t' : 'apply and weren’t'} changed.`,
    );
  }
  return { failed: failed.length > 0, detail: parts.join(' ') };
}
