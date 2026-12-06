import {
  GitHubApiError,
  type GitHubClient,
  isAbortError,
  isOutcomeUncertain,
  rateLimitDelay,
  sleep,
} from '../api/client';
import { describeError } from '../api/errors';
import {
  type CallOptions,
  getRuleset,
  listRepoRulesets,
  type RulesetScope,
  setRulesetBypassActors,
} from '../api/github';
import type { BypassActor, Repository, RulesetSummary } from '../api/types';
import { plural } from './format';

/** What GitHub calls the agent in a ruleset's bypass list. */
export const COPILOT_CLOUD_AGENT = 'Copilot cloud agent';
/** The GitHub App the Copilot cloud agent works as ("Copilot SWE Agent", copilot-swe-agent). */
export const COPILOT_CLOUD_AGENT_APP_ID = 1143301;

const COPILOT_BYPASS: BypassActor = {
  actor_type: 'Integration',
  actor_id: COPILOT_CLOUD_AGENT_APP_ID,
  bypass_mode: 'always',
};

const isCopilot = (actor: BypassActor) =>
  actor.actor_type === 'Integration' && actor.actor_id === COPILOT_CLOUD_AGENT_APP_ID;

/** One branch ruleset that applies to a repository, and whether Copilot cloud agent is on its bypass list. */
export interface RulesetBypass {
  id: number;
  name: string;
  sourceType: 'Repository' | 'Organization' | 'Enterprise';
  /** `null` when the bypass list couldn't be read, or wasn't read because the ruleset lives above the repository. */
  copilot: boolean | null;
}

function sourceTypeOf(summary: RulesetSummary): RulesetBypass['sourceType'] {
  return summary.source_type === 'Organization' || summary.source_type === 'Enterprise' ? summary.source_type : 'Repository';
}

/** The repository's branch rulesets, including organization and enterprise ones, and where Copilot can bypass them. */
export async function readCopilotBypass(client: GitHubClient, repo: Repository, call: CallOptions = {}): Promise<RulesetBypass[]> {
  const owner = repo.owner.login;
  const summaries = await listRepoRulesets(client, owner, repo.name, call);
  const rulesets: RulesetBypass[] = [];
  for (const summary of summaries) {
    const sourceType = sourceTypeOf(summary);
    let copilot: boolean | null = null;
    if (sourceType === 'Repository') {
      try {
        const ruleset = await getRuleset(client, { kind: 'repository', owner, repo: repo.name }, summary.id, call);
        copilot = ruleset.bypass_actors ? ruleset.bypass_actors.some(isCopilot) : null;
      } catch (error) {
        if (isAbortError(error)) throw error;
      }
    }
    rulesets.push({ id: summary.id, name: summary.name, sourceType, copilot });
  }
  return rulesets;
}

export type RulesetOutcome =
  | { name: string; result: 'added' | 'already' | 'removed' | 'absent' }
  | { name: string; result: 'failed'; reason: string };

export interface CopilotBypassOptions {
  /** Also change organization rulesets, which cover every repository they target. */
  includeOrganization: boolean;
  /** Also change enterprise rulesets, which can cover repositories across the enterprise's organizations. */
  includeEnterprise: boolean;
  /** Shared by every repository in one run, so each organization or enterprise ruleset changes once. */
  sharedUpdates: Map<string, Promise<RulesetOutcome>>;
}

export function newCopilotBypassOptions(scope: { organization: boolean; enterprise: boolean }): CopilotBypassOptions {
  return { includeOrganization: scope.organization, includeEnterprise: scope.enterprise, sharedUpdates: new Map() };
}

/**
 * Adds or removes Copilot cloud agent on one ruleset. GitHub replaces the whole bypass list on every write, so a list
 * read earlier could undo a change someone else made since, such as removing a team. A first read decides whether
 * anything needs to change. Then the list is read again right before writing, with both requests' turns taken first so
 * no wait can come between them, and a write stopped by a rate limit starts over from a fresh read instead of resending.
 */
async function changeRuleset(
  client: GitHubClient,
  scope: RulesetScope,
  summary: RulesetSummary,
  enabled: boolean,
  call: CallOptions,
): Promise<RulesetOutcome> {
  const name = summary.name || `ruleset ${summary.id}`;
  const done = enabled ? 'added' : 'removed';
  const decide = (actors: BypassActor[] | undefined): RulesetOutcome | null => {
    if (!actors) {
      return { name, result: 'failed', reason: 'its bypass list is only visible with admin access, so it wasn’t changed.' };
    }
    const present = actors.some(isCopilot);
    if (enabled && present) return { name, result: 'already' };
    if (!enabled && !present) return { name, result: 'absent' };
    return null;
  };

  try {
    const settled = decide((await getRuleset(client, scope, summary.id, call)).bypass_actors);
    if (settled) return settled;
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { name, result: 'failed', reason: describeError(error) };
  }

  for (let attempt = 0; ; attempt += 1) {
    await client.reserve(['GET', 'PUT'], call.waitSignal ?? call.signal);
    let actors: BypassActor[] | undefined;
    try {
      actors = (await getRuleset(client, scope, summary.id, { ...call, reserved: true })).bypass_actors;
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      return { name, result: 'failed', reason: describeError(error) };
    }
    const settled = decide(actors);
    if (settled || !actors) return settled ?? { name, result: 'failed', reason: 'its bypass list couldn’t be read.' };

    const kept = actors
      .filter((actor) => !isCopilot(actor))
      .map(({ actor_id, actor_type, bypass_mode }) => ({ actor_id, actor_type, ...(bypass_mode ? { bypass_mode } : {}) }));
    const next = enabled ? [...kept, COPILOT_BYPASS] : kept;
    try {
      const saved = await setRulesetBypassActors(client, scope, summary.id, next, { ...call, reserved: true });
      if (saved.bypass_actors && saved.bypass_actors.some(isCopilot) !== enabled) {
        return {
          name,
          result: 'failed',
          reason: `GitHub ${enabled ? 'didn’t keep' : 'kept'} ${COPILOT_CLOUD_AGENT} on the bypass list.`,
        };
      }
      return { name, result: done };
    } catch (error) {
      if (isAbortError(error)) throw error;
      // GitHub refused the write, so nothing changed: read the list again rather than resend this one.
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      if (isOutcomeUncertain(error)) {
        // The write may have landed. Read the list back to report it; never write it again.
        try {
          const current = (await getRuleset(client, scope, summary.id, call)).bypass_actors;
          if (current && current.some(isCopilot) === enabled) return { name, result: done };
        } catch (readError) {
          if (isAbortError(readError)) throw readError;
        }
      }
      return { name, result: 'failed', reason: describeError(error) };
    }
  }
}

const MAX_RULESET_ATTEMPTS = 4;

/** After GitHub's rate limit stops a read or write, waits as long as GitHub asks and says whether to try again. */
async function waitAfterRateLimit(error: unknown, attempt: number, call: CallOptions): Promise<boolean> {
  if (!(error instanceof GitHubApiError) || !error.isRateLimited || attempt + 1 >= MAX_RULESET_ATTEMPTS) return false;
  const delay = rateLimitDelay(error, attempt);
  call.onWait?.(Date.now() + delay, 'GitHub rate limit reached. Waiting before reading the ruleset again.');
  try {
    await sleep(delay, call.waitSignal ?? call.signal);
  } finally {
    call.onWait?.(null, '');
  }
  return true;
}

const listFormat = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const quoted = (outcomes: readonly RulesetOutcome[]) => listFormat.format(outcomes.map((outcome) => `“${outcome.name}”`));

export interface CopilotBypassResult {
  failed: boolean;
  detail: string;
}

/**
 * Adds Copilot cloud agent to, or removes it from, the bypass list of every branch ruleset in one repository.
 * Organization and enterprise rulesets change only when asked. Classic branch protection has no bypass list it can join.
 */
export async function setCopilotBypass(
  client: GitHubClient,
  repo: Repository,
  enabled: boolean,
  options: CopilotBypassOptions,
  call: CallOptions,
): Promise<CopilotBypassResult> {
  const owner = repo.owner.login;
  let summaries: RulesetSummary[];
  try {
    summaries = await listRepoRulesets(client, owner, repo.name, call);
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { failed: true, detail: `Couldn’t read the repository’s rulesets. ${describeError(error)}` };
  }
  if (summaries.length === 0) {
    return {
      failed: false,
      detail: `No branch rulesets apply to this repository, so ${COPILOT_CLOUD_AGENT} wasn’t added anywhere. Classic branch protection rules have no bypass list it can join.`,
    };
  }

  const outcomes: RulesetOutcome[] = [];
  let organizationSkipped = 0;
  let enterpriseSkipped = 0;
  // Organization and enterprise rulesets cover many repositories, so each one changes once per run.
  const shared = (key: string, scope: RulesetScope, summary: RulesetSummary) => {
    let pending = options.sharedUpdates.get(key);
    if (!pending) {
      pending = changeRuleset(client, scope, summary, enabled, call);
      options.sharedUpdates.set(key, pending);
    }
    return pending;
  };
  for (const summary of summaries) {
    const sourceType = sourceTypeOf(summary);
    if (sourceType === 'Repository') {
      outcomes.push(await changeRuleset(client, { kind: 'repository', owner, repo: repo.name }, summary, enabled, call));
    } else if (sourceType === 'Organization') {
      if (options.includeOrganization) {
        outcomes.push(
          await shared(`organization:${summary.id}`, { kind: 'organization', org: summary.source || owner }, summary),
        );
      } else {
        organizationSkipped += 1;
      }
    } else if (options.includeEnterprise && summary.source) {
      outcomes.push(await shared(`enterprise:${summary.id}`, { kind: 'enterprise', enterprise: summary.source }, summary));
    } else {
      enterpriseSkipped += 1;
    }
  }

  const by = (result: RulesetOutcome['result']) => outcomes.filter((outcome) => outcome.result === result);
  const failed = outcomes.flatMap((outcome) => (outcome.result === 'failed' ? [outcome] : []));
  const parts: string[] = [];
  if (by('added').length > 0) parts.push(`${COPILOT_CLOUD_AGENT} added to the bypass list of ${quoted(by('added'))}.`);
  if (by('already').length > 0) parts.push(`${COPILOT_CLOUD_AGENT} was already on the bypass list of ${quoted(by('already'))}.`);
  if (by('removed').length > 0) parts.push(`${COPILOT_CLOUD_AGENT} removed from the bypass list of ${quoted(by('removed'))}.`);
  if (!enabled && by('removed').length === 0 && failed.length === 0) {
    parts.push(`${COPILOT_CLOUD_AGENT} wasn’t on any bypass list here.`);
  }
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
