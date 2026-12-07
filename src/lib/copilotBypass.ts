import { type GitHubClient, isAbortError, isOutcomeUncertain, throwIfStopped } from '../api/client';
import { describeError } from '../api/errors';
import { sleep, waitToStartOver } from '../api/retry';
import {
  type CallOptions,
  getRuleset,
  getRulesetVersionBypass,
  HISTORY_PAGE_SIZE,
  listRepoRulesets,
  listRulesetHistory,
  type RulesetScope,
  setRulesetBypassActors,
} from '../api/github';
import type { BypassActor, Repository, Ruleset, RulesetSummary, RulesetVersion } from '../api/types';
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
  /** `needsReview`: the change landed, but someone should check the list. See changeRuleset. */
  | { name: string; result: 'added' | 'removed'; note?: string; needsReview?: boolean }
  | { name: string; result: 'already' | 'absent' }
  /** Whether the change landed isn't known. */
  | { name: string; result: 'unconfirmed'; reason: string }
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
function bypassChange(before: readonly BypassActor[], after: readonly BypassActor[]): BypassChange {
  const beforeKeys = new Set(before.map(actorKey));
  const afterKeys = new Set(after.map(actorKey));
  return {
    removed: before.filter((actor) => !isCopilot(actor) && !afterKeys.has(actorKey(actor))),
    added: after.filter((actor) => !isCopilot(actor) && !beforeKeys.has(actorKey(actor))),
  };
}

/** The list to write: the current one with Copilot cloud agent added or removed. */
function nextBypassList(current: readonly BypassActor[], enabled: boolean): BypassActor[] {
  const next = current.filter((actor) => !isCopilot(actor)).map(plainActor);
  return enabled ? [...next, COPILOT_BYPASS] : next;
}

const sameList = (a: readonly BypassActor[], b: readonly BypassActor[]) => {
  const keys = new Set(a.map(actorKey));
  return a.length === b.length && b.every((actor) => keys.has(actorKey(actor)));
};

const MAX_RULESET_ATTEMPTS = 4;
/** GitHub stamps a write and its version in the history separately, a fraction of a second apart. */
const SAME_WRITE_WINDOW_MS = 2_000;
const HISTORY_READS = 3;
const HISTORY_READ_GAP_MS = 1_000;
const MAX_CANDIDATES = 5;

type Interleaving =
  | { status: 'clear' }
  | { status: 'unconfirmed'; why: string }
  | { status: 'changed'; change: BypassChange; copilotChanged: boolean };

const closeTo = (stamp: string, savedAt: number) => {
  const at = Date.parse(stamp);
  return !Number.isNaN(at) && Math.abs(at - savedAt) <= SAME_WRITE_WINDOW_MS;
};

/**
 * Finds this app's write among the versions newer than `base`. GitHub's response doesn't name the version it made, so
 * the version must be by this user, stamped within moments of the write, and hold exactly the list written. The same
 * account saving from somewhere else counts as someone else. It also has to be the newest version on two reads a second
 * apart: a lagging history could show an earlier matching write before this one and any change saved between them.
 */
async function findOwnVersion(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  base: number,
  written: readonly BypassActor[],
  actorId: number,
  savedAt: number,
  listAt: (versionId: number) => Promise<BypassActor[] | undefined>,
  call: CallOptions,
): Promise<{ ours: RulesetVersion; newer: RulesetVersion[] } | { why: string }> {
  if (Number.isNaN(savedAt)) return { why: 'GitHub didn’t say when it saved this change' };
  let previous: number | undefined;
  let matched = false;
  for (let reads = 1; reads <= HISTORY_READS; reads += 1) {
    if (reads > 1) await sleep(HISTORY_READ_GAP_MS, call.waitSignal ?? call.signal);
    const history = await listRulesetHistory(client, scope, id, call);
    const oldest = history[history.length - 1];
    if (history.length >= HISTORY_PAGE_SIZE && oldest && oldest.version_id > base) {
      return { why: 'more changes landed at the same moment than one read of its history shows' };
    }
    const newer = history.filter((version) => version.version_id > base);
    const candidates = newer.filter((version) => version.actor_id === actorId && closeTo(version.updated_at, savedAt));
    if (candidates.length > MAX_CANDIDATES) return { why: 'too many changes by your account landed at the same moment' };
    const matches: RulesetVersion[] = [];
    for (const candidate of candidates) {
      const list = await listAt(candidate.version_id);
      if (list && sameList(list, written)) matches.push(candidate);
    }
    if (matches.length > 1) return { why: 'more than one change matching this one is in its history' };
    const [match] = matches;
    matched ||= match !== undefined;
    const newest = match && match.version_id === newer[0]?.version_id ? match : undefined;
    if (newest && newest.version_id === previous) return { ours: newest, newer };
    previous = newest?.version_id;
  }
  return { why: matched ? 'other changes landed right around this one' : 'this change isn’t in its history yet' };
}

/**
 * Whether someone else saved the ruleset between version `base`, which this app read, and this app's write, which
 * replaced their change. Returns what they changed.
 */
async function interleaving(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  base: number,
  read: readonly BypassActor[],
  written: readonly BypassActor[],
  actorId: number,
  savedAt: number,
  call: CallOptions,
): Promise<Interleaving> {
  const lists = new Map<number, Promise<BypassActor[] | undefined>>();
  const listAt = (versionId: number) => {
    let list = lists.get(versionId);
    if (!list) {
      list = getRulesetVersionBypass(client, scope, id, versionId, call);
      lists.set(versionId, list);
    }
    return list;
  };
  const found = await findOwnVersion(client, scope, id, base, written, actorId, savedAt, listAt, call);
  if ('why' in found) return { status: 'unconfirmed', why: found.why };
  // Newest first, so the first is the version this app's write replaced.
  const [replaced] = found.newer.filter((version) => version.version_id < found.ours.version_id);
  if (!replaced) return { status: 'clear' };
  const theirs = await listAt(replaced.version_id);
  if (!theirs) return { status: 'unconfirmed', why: 'another change landed at the same moment and its bypass list isn’t visible' };
  const changed = sameMomentChange(read, theirs, written);
  return changed ? { status: 'changed', ...changed } : { status: 'clear' };
}

/**
 * What someone else changed between the list this app read and `theirs`, which this app's write then replaced with
 * `written`. A change to Copilot cloud agent's own entry counts only when this write set it differently, not when
 * both made the same change.
 */
export function sameMomentChange(
  read: readonly BypassActor[],
  theirs: readonly BypassActor[],
  written: readonly BypassActor[],
): { change: BypassChange; copilotChanged: boolean } | null {
  const change = bypassChange(read, theirs);
  const copilotChanged =
    !sameList(read.filter(isCopilot), theirs.filter(isCopilot)) && !sameList(theirs.filter(isCopilot), written.filter(isCopilot));
  return change.removed.length > 0 || change.added.length > 0 || copilotChanged ? { change, copilotChanged } : null;
}

const sentence = (note: string, index: number) => (index === 0 ? note : note.charAt(0).toUpperCase() + note.slice(1));
const describeActor = (actor: BypassActor) => (actor.actor_id === null ? actor.actor_type : `${actor.actor_type} ${actor.actor_id}`);
const them = (count: number) => (count === 1 ? 'it' : 'them');

/**
 * Adds or removes Copilot cloud agent on one ruleset. GitHub replaces the whole bypass list on every write and has no
 * conditional write, so this checks the ruleset's history instead: it notes the newest version, reads the list, and
 * writes, back to back on turns taken together. Any version saved between the one it read and its own write came from
 * someone else at the same moment, and this write undid it. Writing again could undo a newer change in turn, so
 * nothing is written back: the ruleset is reported for review, naming what was undone. A write stopped by a rate limit
 * starts over from a fresh read instead of being resent, and Stop is checked right before writing. Once a write has
 * landed, stopping the run still reports it.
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
  const stop = call.waitSignal ?? call.signal;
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

  /** After a write that may have landed: says what the list holds now, and never writes it again blindly. */
  const readBack = async (reason: string): Promise<RulesetOutcome> => {
    let now: string | undefined;
    try {
      const current = (await getRuleset(client, scope, summary.id, call)).bypass_actors;
      if (current) now = `${COPILOT_CLOUD_AGENT} ${current.some(isCopilot) ? 'is' : 'isn’t'} on its bypass list now`;
    } catch {
      // Reported without the list's current state.
    }
    return { name, result: 'unconfirmed', reason: `${reason}, and ${now ?? 'its bypass list couldn’t be read back'}` };
  };

  const reported = (check: Interleaving): RulesetOutcome => {
    if (check.status === 'clear') return { name, result: done };
    const notes: string[] = [];
    if (check.status === 'unconfirmed') {
      notes.push(`${check.why}, so whether anyone else changed the list at the same moment couldn’t be confirmed.`);
    } else {
      const { removed, added } = check.change;
      if (removed.length > 0) {
        notes.push(`someone else removed ${listFormat.format(removed.map(describeActor))} at the same moment, and this save put ${them(removed.length)} back.`);
      }
      if (added.length > 0) {
        notes.push(`someone else added ${listFormat.format(added.map(describeActor))} at the same moment, and this save replaced ${them(added.length)}.`);
      }
      if (check.copilotChanged) {
        notes.push(`someone else changed ${COPILOT_CLOUD_AGENT}’s own entry at the same moment, and this save replaced their change.`);
      }
    }
    notes.push('check its bypass list and history.');
    return { name, result: done, note: notes.map(sentence).join(' '), needsReview: true };
  };

  for (let attempt = 0; ; attempt += 1) {
    let base: number;
    let read: BypassActor[] | undefined;
    try {
      throwIfStopped(stop);
      await client.reserve(['GET', 'GET', 'PUT'], stop);
      // History first: a write landing between these two reads can only look like a conflict, never hide one.
      base = (await listRulesetHistory(client, scope, summary.id, { ...call, reserved: true }))[0]?.version_id ?? 0;
      read = (await getRuleset(client, scope, summary.id, { ...call, reserved: true })).bypass_actors;
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      return { name, result: 'failed', reason: `${describeError(error)} The bypass list wasn’t changed.` };
    }
    if (!read) return hidden;
    const settled = decide(read);
    if (settled) return settled;
    const next = nextBypassList(read, enabled);

    // Stopping before this write leaves the ruleset as it was.
    throwIfStopped(stop);
    let saved: Ruleset;
    try {
      saved = await setRulesetBypassActors(client, scope, summary.id, next, { ...call, reserved: true });
    } catch (error) {
      // A cancelled request may still have reached GitHub.
      if (isAbortError(error)) return readBack('the run was stopped while saving');
      // GitHub refused the write, so nothing changed: read again rather than resend this list.
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      if (isOutcomeUncertain(error)) return readBack('the connection dropped while saving');
      return { name, result: 'failed', reason: describeError(error) };
    }
    if (saved.bypass_actors && saved.bypass_actors.some(isCopilot) !== enabled) {
      return { name, result: 'failed', reason: `GitHub ${enabled ? 'didn’t keep' : 'kept'} ${COPILOT_CLOUD_AGENT} on the bypass list.` };
    }

    let check: Interleaving;
    try {
      const savedAt = Date.parse(saved.updated_at ?? '');
      check = await interleaving(client, scope, summary.id, base, read, saved.bypass_actors ?? next, actorId, savedAt, call);
    } catch (error) {
      const why = isAbortError(error)
        ? 'the run was stopped before this change was checked against its history'
        : `its history couldn’t be read (${describeError(error)})`;
      check = { status: 'unconfirmed', why };
    }
    return reported(check);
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
const changedSomething = (outcome: RulesetOutcome) =>
  outcome.result === 'added' || outcome.result === 'removed' || outcome.result === 'unconfirmed';

export interface CopilotBypassResult {
  failed: boolean;
  /** A change landed but couldn't be confirmed, undid someone else's change at the same moment, or was cut short. */
  needsReview?: boolean;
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
  let stopped = false;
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
    // Nothing starts after Stop. Once a ruleset here has changed, the result still reports it.
    if ((call.waitSignal ?? call.signal)?.aborted) {
      if (!outcomes.some(changedSomething)) throwIfStopped(call.waitSignal ?? call.signal);
      stopped = true;
      break;
    }
    const sourceType = sourceTypeOf(summary);
    let change: Promise<RulesetOutcome> | undefined;
    if (sourceType === 'Repository') {
      change = changeRuleset(client, { kind: 'repository', owner, repo: repo.name }, summary, enabled, call, options.actorId);
    } else if (sourceType === 'Organization') {
      if (options.includeOrganization) {
        change = shared(`organization:${summary.id}`, { kind: 'organization', org: summary.source || owner }, summary);
      } else {
        organizationSkipped += 1;
      }
    } else if (options.includeEnterprise && summary.source) {
      change = shared(`enterprise:${summary.id}`, { kind: 'enterprise', enterprise: summary.source }, summary);
    } else {
      enterpriseSkipped += 1;
    }
    if (!change) continue;
    try {
      outcomes.push(await change);
    } catch (error) {
      // A ruleset stopped before its write is unchanged; once one here has changed, the result still reports it.
      if (!isAbortError(error) || !outcomes.some(changedSomething)) throw error;
      stopped = true;
      break;
    }
  }

  const by = (result: RulesetOutcome['result']) => outcomes.filter((outcome) => outcome.result === result);
  const failed = outcomes.flatMap((outcome) => (outcome.result === 'failed' ? [outcome] : []));
  const unconfirmed = outcomes.flatMap((outcome) => (outcome.result === 'unconfirmed' ? [outcome] : []));
  const parts: string[] = [];
  if (by('added').length > 0) parts.push(`${COPILOT_CLOUD_AGENT} added to the bypass list of ${quoted(by('added'))}.`);
  if (by('already').length > 0) parts.push(`${COPILOT_CLOUD_AGENT} was already on the bypass list of ${quoted(by('already'))}.`);
  if (by('removed').length > 0) parts.push(`${COPILOT_CLOUD_AGENT} removed from the bypass list of ${quoted(by('removed'))}.`);
  if (!enabled && by('removed').length === 0 && failed.length === 0 && unconfirmed.length === 0 && !stopped) {
    parts.push(`${COPILOT_CLOUD_AGENT} wasn’t on any bypass list here.`);
  }
  for (const outcome of failed) parts.push(`Couldn’t change “${outcome.name}”: ${outcome.reason}`);
  for (const outcome of unconfirmed) parts.push(`Couldn’t confirm whether “${outcome.name}” changed: ${outcome.reason}.`);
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
  if (stopped) parts.push('The run was stopped before the remaining rulesets were changed.');
  const needsReview =
    stopped ||
    unconfirmed.length > 0 ||
    outcomes.some((outcome) => (outcome.result === 'added' || outcome.result === 'removed') && outcome.needsReview);
  return { failed: failed.length > 0, ...(needsReview ? { needsReview } : {}), detail: parts.join(' ') };
}
