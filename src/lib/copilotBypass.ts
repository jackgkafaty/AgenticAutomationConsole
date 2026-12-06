import { type GitHubClient, isAbortError, isOutcomeUncertain } from '../api/client';
import { describeError } from '../api/errors';
import { waitToStartOver } from '../api/retry';
import {
  type CallOptions,
  getRuleset,
  getRulesetVersionBypass,
  listRepoRulesets,
  listRulesetHistory,
  type RulesetScope,
  setRulesetBypassActors,
} from '../api/github';
import type { BypassActor, Repository, Ruleset, RulesetSummary } from '../api/types';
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
  | { name: string; result: 'added' | 'removed'; note?: string }
  | { name: string; result: 'already' | 'absent' }
  | { name: string; result: 'failed'; reason: string };

export interface CopilotBypassOptions {
  /** Also change organization rulesets, which cover every repository they target. */
  includeOrganization: boolean;
  /** Also change enterprise rulesets, which can cover repositories across the enterprise's organizations. */
  includeEnterprise: boolean;
  /** The signed-in user's ID, which tells this app's writes apart from anyone else's in a ruleset's history. */
  actorId: number;
  /** Shared by every repository in one run, so each organization or enterprise ruleset changes once. */
  sharedUpdates: Map<string, Promise<RulesetOutcome>>;
}

export function newCopilotBypassOptions(scope: {
  organization: boolean;
  enterprise: boolean;
  actorId: number;
}): CopilotBypassOptions {
  return {
    includeOrganization: scope.organization,
    includeEnterprise: scope.enterprise,
    actorId: scope.actorId,
    sharedUpdates: new Map(),
  };
}

/** Bypass entries someone else removed or added, leaving Copilot cloud agent out. */
export interface BypassChange {
  removed: BypassActor[];
  added: BypassActor[];
}

const actorKey = (actor: BypassActor) => `${actor.actor_type}:${actor.actor_id ?? ''}:${actor.bypass_mode ?? ''}`;
const plainActor = ({ actor_id, actor_type, bypass_mode }: BypassActor): BypassActor => ({
  actor_id,
  actor_type,
  ...(bypass_mode ? { bypass_mode } : {}),
});

/** What changed between two versions of a bypass list, apart from Copilot cloud agent. */
export function bypassChange(before: readonly BypassActor[], after: readonly BypassActor[]): BypassChange {
  const beforeKeys = new Set(before.map(actorKey));
  const afterKeys = new Set(after.map(actorKey));
  return {
    removed: before.filter((actor) => !isCopilot(actor) && !afterKeys.has(actorKey(actor))),
    added: after.filter((actor) => !isCopilot(actor) && !beforeKeys.has(actorKey(actor))),
  };
}

/** The list to write: the current one with Copilot cloud agent added or removed, keeping someone else's change. */
export function nextBypassList(current: readonly BypassActor[], enabled: boolean, keep?: BypassChange): BypassActor[] {
  const removed = new Set((keep?.removed ?? []).map(actorKey));
  const next = current.filter((actor) => !isCopilot(actor) && !removed.has(actorKey(actor))).map(plainActor);
  const present = new Set(next.map(actorKey));
  for (const actor of keep?.added ?? []) {
    if (present.has(actorKey(actor))) continue;
    next.push(plainActor(actor));
    present.add(actorKey(actor));
  }
  return enabled ? [...next, COPILOT_BYPASS] : next;
}

function combine(first: BypassChange | undefined, later: BypassChange): BypassChange {
  const laterAdded = new Set(later.added.map(actorKey));
  const laterRemoved = new Set(later.removed.map(actorKey));
  return {
    removed: [...(first?.removed ?? []).filter((actor) => !laterAdded.has(actorKey(actor))), ...later.removed],
    added: [...(first?.added ?? []).filter((actor) => !laterRemoved.has(actorKey(actor))), ...later.added],
  };
}

const sameList = (a: readonly BypassActor[], b: readonly BypassActor[]) => {
  const keys = new Set(a.map(actorKey));
  return a.length === b.length && b.every((actor) => keys.has(actorKey(actor)));
};

const MAX_RULESET_ATTEMPTS = 4;
const KEPT_NOTE = 'someone else changed its bypass list at the same moment, and their change was kept.';

type Interleaving = { status: 'clear' } | { status: 'unconfirmed'; why: string } | { status: 'changed'; change: BypassChange };

/**
 * Whether someone else saved the ruleset between version `base`, which this app read, and this app's write. Their
 * write was undone by this one, so it returns what they changed, to write again with their change kept.
 */
async function interleaving(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  base: number,
  read: readonly BypassActor[],
  actorId: number,
  saved: Ruleset,
  call: CallOptions,
): Promise<Interleaving> {
  const newer = (await listRulesetHistory(client, scope, id, call)).filter((version) => version.version_id > base);
  const savedAt = Date.parse(saved.updated_at ?? '');
  const ours =
    newer.find((version) => version.actor_id === actorId && Date.parse(version.updated_at) === savedAt) ??
    newer.find((version) => version.actor_id === actorId);
  if (!ours) return { status: 'unconfirmed', why: 'this change isn’t in its history yet' };
  const between = newer.filter((version) => version.version_id < ours.version_id);
  if (between.length === 0) return { status: 'clear' };
  const theirs = await getRulesetVersionBypass(client, scope, id, between[0]!.version_id, call);
  if (!theirs) return { status: 'unconfirmed', why: 'another change landed at the same moment and its bypass list isn’t visible' };
  const change = bypassChange(read, theirs);
  return change.removed.length > 0 || change.added.length > 0 ? { status: 'changed', change } : { status: 'clear' };
}

/**
 * Adds or removes Copilot cloud agent on one ruleset. GitHub replaces the whole bypass list on every write and has no
 * conditional write, so this checks the ruleset's history instead: it notes the newest version, reads the list, and
 * writes, back to back on turns taken together. Then any version saved between the one it read and its own write came
 * from someone else at the same moment and was undone by this write, so it writes again with their change kept, such
 * as a team they removed. A write stopped by a rate limit starts over from a fresh read instead of being resent.
 */
async function changeRuleset(
  client: GitHubClient,
  scope: RulesetScope,
  summary: RulesetSummary,
  enabled: boolean,
  call: CallOptions,
  actorId: number,
): Promise<RulesetOutcome> {
  const name = summary.name || `ruleset ${summary.id}`;
  const done = enabled ? 'added' : 'removed';
  const hidden: RulesetOutcome = {
    name,
    result: 'failed',
    reason: 'its bypass list is only visible with admin access, so it wasn’t changed.',
  };
  const decide = (actors: BypassActor[]): RulesetOutcome | null => {
    const present = actors.some(isCopilot);
    if (enabled && present) return { name, result: 'already' };
    if (!enabled && !present) return { name, result: 'absent' };
    return null;
  };

  // A first read decides whether anything needs to change.
  try {
    const actors = (await getRuleset(client, scope, summary.id, call)).bypass_actors;
    if (!actors) return hidden;
    const settled = decide(actors);
    if (settled) return settled;
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { name, result: 'failed', reason: describeError(error) };
  }

  let keep: BypassChange | undefined;
  for (let attempt = 0; ; attempt += 1) {
    await client.reserve(['GET', 'GET', 'PUT'], call.waitSignal ?? call.signal);
    let base: number;
    let actors: BypassActor[] | undefined;
    try {
      // History first: a write landing between these two reads can only look like a conflict, never hide one.
      base = (await listRulesetHistory(client, scope, summary.id, { ...call, reserved: true }))[0]?.version_id ?? 0;
      actors = (await getRuleset(client, scope, summary.id, { ...call, reserved: true })).bypass_actors;
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      return { name, result: 'failed', reason: `${describeError(error)} The bypass list wasn’t changed.` };
    }
    if (!actors) return hidden;
    if (!keep) {
      const settled = decide(actors);
      if (settled) return settled;
    }
    const next = nextBypassList(actors, enabled, keep);
    if (keep && sameList(next, actors)) return { name, result: done, note: KEPT_NOTE };

    let saved: Ruleset;
    try {
      saved = await setRulesetBypassActors(client, scope, summary.id, next, { ...call, reserved: true });
    } catch (error) {
      if (isAbortError(error)) throw error;
      // GitHub refused the write, so nothing changed: read again rather than resend this list.
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      if (isOutcomeUncertain(error)) {
        // The write may have landed. Read the list back to report it; never write it again blindly.
        try {
          const current = (await getRuleset(client, scope, summary.id, call)).bypass_actors;
          if (current && current.some(isCopilot) === enabled) {
            return { name, result: done, note: 'the connection dropped while saving, so whether anyone else changed the list at the same moment couldn’t be confirmed.' };
          }
        } catch (readError) {
          if (isAbortError(readError)) throw readError;
        }
      }
      return { name, result: 'failed', reason: describeError(error) };
    }
    if (saved.bypass_actors && saved.bypass_actors.some(isCopilot) !== enabled) {
      return { name, result: 'failed', reason: `GitHub ${enabled ? 'didn’t keep' : 'kept'} ${COPILOT_CLOUD_AGENT} on the bypass list.` };
    }

    let check: Interleaving;
    try {
      check = await interleaving(client, scope, summary.id, base, actors, actorId, saved, call);
    } catch (error) {
      if (isAbortError(error)) throw error;
      check = { status: 'unconfirmed', why: `its history couldn’t be read (${describeError(error)})` };
    }
    if (check.status === 'clear') return { name, result: done, ...(keep ? { note: KEPT_NOTE } : {}) };
    if (check.status === 'unconfirmed') {
      return { name, result: done, note: `${check.why}, so whether anyone else changed the list at the same moment couldn’t be confirmed. Check its history.` };
    }
    if (attempt + 1 >= MAX_RULESET_ATTEMPTS) {
      return { name, result: 'failed', reason: 'others kept changing its bypass list at the same moment. Check its history in the settings.' };
    }
    keep = combine(keep, check.change);
  }
}

const waitAfterRateLimit = (error: unknown, attempt: number, call: CallOptions) =>
  waitToStartOver(error, attempt, MAX_RULESET_ATTEMPTS, {
    signal: call.waitSignal ?? call.signal,
    onWait: call.onWait,
    reason: 'GitHub rate limit reached. Waiting before reading the ruleset again.',
  });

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
      pending = changeRuleset(client, scope, summary, enabled, call, options.actorId);
      options.sharedUpdates.set(key, pending);
    }
    return pending;
  };
  for (const summary of summaries) {
    const sourceType = sourceTypeOf(summary);
    if (sourceType === 'Repository') {
      outcomes.push(await changeRuleset(client, { kind: 'repository', owner, repo: repo.name }, summary, enabled, call, options.actorId));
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
  for (const outcome of outcomes) {
    if ((outcome.result === 'added' || outcome.result === 'removed') && outcome.note) {
      parts.push(`For “${outcome.name}”, ${outcome.note}`);
    }
  }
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
