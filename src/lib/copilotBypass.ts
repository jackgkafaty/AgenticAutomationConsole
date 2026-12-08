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
  /** Whether the change landed isn't known. `note` says what was taken back in case it did. */
  | { name: string; result: 'unconfirmed'; reason: string; note?: string }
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

/** Bypass entries someone else removed, added, or gave another bypass mode, leaving Copilot cloud agent out. */
export interface BypassChange {
  removed: BypassActor[];
  added: BypassActor[];
  /** Each entry as it was, and as they left it. */
  changed: { from: BypassActor; to: BypassActor }[];
}

/**
 * An entry someone else took off the bypass list, or narrowed, at about the same moment as this app's write, which the
 * write then put back as it was. `to` is the entry as they left it, or null when they removed it.
 */
export interface Narrowing {
  entry: BypassActor;
  to: BypassActor | null;
}

// GitHub reads an entry without a bypass mode as `always`.
const modeOf = (actor: BypassActor) => actor.bypass_mode ?? 'always';
const actorKey = (actor: BypassActor) => `${actor.actor_type}:${actor.actor_id ?? ''}:${modeOf(actor)}`;
/** Who an entry is for, whatever its bypass mode. */
const actorIdentity = (actor: BypassActor) => `${actor.actor_type}:${actor.actor_id ?? ''}`;
const plainActor = ({ actor_id, actor_type, bypass_mode }: BypassActor): BypassActor => ({
  actor_id,
  actor_type,
  ...(bypass_mode ? { bypass_mode } : {}),
});
/** Bypass modes from narrowest to widest: on pull requests only, always with a bypass, and exempt from the rules. */
const MODES = ['pull_request', 'always', 'exempt'];
const modeRank = (actor: BypassActor) => MODES.indexOf(modeOf(actor));

/** What changed between two versions of a bypass list, apart from Copilot cloud agent. */
function bypassChange(before: readonly BypassActor[], after: readonly BypassActor[]): BypassChange {
  const was = new Map(before.filter((actor) => !isCopilot(actor)).map((actor) => [actorIdentity(actor), actor]));
  const now = new Map(after.filter((actor) => !isCopilot(actor)).map((actor) => [actorIdentity(actor), actor]));
  return {
    removed: [...was].flatMap(([identity, actor]) => (now.has(identity) ? [] : [actor])),
    added: [...now].flatMap(([identity, actor]) => (was.has(identity) ? [] : [actor])),
    changed: [...was].flatMap(([identity, from]) => {
      const to = now.get(identity);
      return to && actorKey(to) !== actorKey(from) ? [{ from, to }] : [];
    }),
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

/**
 * The entries `theirs`, a version saved after this app read `read`, removed or narrowed, which this app's write then
 * put back, or left wider, in `written`. Entries they added or widened aren't included: putting those back would give
 * someone access, so they're only reported. Neither is an entry the write added itself, Copilot cloud agent's: that's
 * the change it set out to make. Entries are matched by who they're for, since a take-back writes some with a
 * narrower mode than it read.
 */
export function undoneNarrowings(
  read: readonly BypassActor[],
  theirs: readonly BypassActor[],
  written: readonly BypassActor[],
): Narrowing[] {
  const readIds = new Set(read.map(actorIdentity));
  const left = new Map(theirs.map((actor) => [actorIdentity(actor), actor]));
  return written.flatMap((entry): Narrowing[] => {
    if (!readIds.has(actorIdentity(entry))) return [];
    const theirsEntry = left.get(actorIdentity(entry));
    if (!theirsEntry) return [{ entry: plainActor(entry), to: null }];
    const from = modeRank(entry);
    const to = modeRank(theirsEntry);
    return from >= 0 && to >= 0 && to < from ? [{ entry: plainActor(entry), to: plainActor(theirsEntry) }] : [];
  });
}

/**
 * `current` with each narrowing taken back wherever its entry is still as this app's write left it: removed again, or
 * narrowed again. It never adds an entry or widens one, and an entry someone has changed since stays as they left it.
 */
export function withNarrowings(
  current: readonly BypassActor[],
  narrowings: readonly Narrowing[],
): { list: BypassActor[]; applied: Narrowing[] } {
  const byEntry = new Map(narrowings.map((narrowing) => [actorKey(narrowing.entry), narrowing]));
  const list: BypassActor[] = [];
  const applied: Narrowing[] = [];
  for (const actor of current) {
    const narrowing = byEntry.get(actorKey(actor));
    if (!narrowing) {
      list.push(plainActor(actor));
      continue;
    }
    applied.push(narrowing);
    if (narrowing.to) list.push(plainActor(narrowing.to));
  }
  return { list, applied };
}

/** One narrowing per entry: the narrowest any version made. */
function narrowest(narrowings: readonly Narrowing[]): Narrowing[] {
  const byEntry = new Map<string, Narrowing>();
  for (const narrowing of narrowings) {
    const key = actorKey(narrowing.entry);
    const known = byEntry.get(key);
    if (!known || (known.to !== null && (narrowing.to === null || modeRank(narrowing.to) < modeRank(known.to)))) {
      byEntry.set(key, narrowing);
    }
  }
  return [...byEntry.values()];
}

const MAX_RULESET_ATTEMPTS = 4;
/** GitHub stamps a write and its version in the history separately, a fraction of a second apart. */
const SAME_WRITE_WINDOW_MS = 2_000;
const HISTORY_READS = 3;
const HISTORY_READ_GAP_MS = 1_000;
const MAX_CANDIDATES = 5;
/** How many writes taking entries back may make while other changes keep landing at the same moment. */
const MAX_TAKE_BACKS = 3;

type Interleaving =
  | { status: 'clear' }
  /** `narrowings`: whatever any version since the read removed or narrowed, which this write may have undone. */
  | { status: 'unconfirmed'; why: string; narrowings: Narrowing[] }
  | { status: 'changed'; change: BypassChange; copilotChanged: boolean; narrowings: Narrowing[] };

const closeTo = (stamp: string, savedAt: number) => {
  const at = Date.parse(stamp);
  return !Number.isNaN(at) && Math.abs(at - savedAt) <= SAME_WRITE_WINDOW_MS;
};

/**
 * Finds this app's write among the versions newer than `base`. GitHub's response doesn't name the version it made, so
 * the version must be by this user, stamped within moments of the write, and hold exactly the list written. The same
 * account saving from somewhere else counts as someone else. It also has to be the newest version on two reads a second
 * apart: a lagging history could show an earlier matching write before this one and any change saved between them.
 * Without the write's time (`savedAt` is NaN), as after a write that may not have landed, it only reads the history,
 * three times a second apart, for the versions since `base`.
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
): Promise<{ ours: RulesetVersion; newer: RulesetVersion[] } | { why: string; newer: RulesetVersion[] }> {
  let previous: number | undefined;
  let matched = false;
  let newer: RulesetVersion[] = [];
  for (let reads = 1; reads <= HISTORY_READS; reads += 1) {
    if (reads > 1) await sleep(HISTORY_READ_GAP_MS, call.waitSignal ?? call.signal);
    const history = await listRulesetHistory(client, scope, id, call);
    newer = history.filter((version) => version.version_id > base);
    const oldest = history[history.length - 1];
    if (history.length >= HISTORY_PAGE_SIZE && oldest && oldest.version_id > base) {
      return { why: 'more changes landed at the same moment than one read of its history shows', newer };
    }
    if (Number.isNaN(savedAt)) continue;
    const candidates = newer.filter((version) => version.actor_id === actorId && closeTo(version.updated_at, savedAt));
    if (candidates.length > MAX_CANDIDATES) return { why: 'too many changes by your account landed at the same moment', newer };
    const matches: RulesetVersion[] = [];
    for (const candidate of candidates) {
      const list = await listAt(candidate.version_id);
      if (list && sameList(list, written)) matches.push(candidate);
    }
    if (matches.length > 1) return { why: 'more than one change matching this one is in its history', newer };
    const [match] = matches;
    matched ||= match !== undefined;
    const newest = match && match.version_id === newer[0]?.version_id ? match : undefined;
    if (newest && newest.version_id === previous) return { ours: newest, newer };
    previous = newest?.version_id;
  }
  if (Number.isNaN(savedAt)) return { why: 'GitHub didn’t say when it saved this change', newer };
  return { why: matched ? 'other changes landed right around this one' : 'this change isn’t in its history yet', newer };
}

/**
 * Whether someone else saved the ruleset between version `base`, which this app read, and this app's write, which
 * replaced their change. Returns what they changed, and what they removed or narrowed that the write put back. When the
 * write can't be told apart in the history, every version since the read counts, so nothing it may have undone is
 * missed: taking back more than needed only removes access.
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
  if ('why' in found) {
    const narrowings: Narrowing[] = [];
    for (const version of found.newer) {
      try {
        const list = await listAt(version.version_id);
        if (list) narrowings.push(...undoneNarrowings(read, list, written));
      } catch {
        // A version that can't be read adds nothing; the result is unconfirmed either way.
      }
    }
    return { status: 'unconfirmed', why: found.why, narrowings: narrowest(narrowings) };
  }
  // Newest first, so the first is the version this app's write replaced.
  const [replaced] = found.newer.filter((version) => version.version_id < found.ours.version_id);
  if (!replaced) return { status: 'clear' };
  const theirs = await listAt(replaced.version_id);
  if (!theirs) {
    return { status: 'unconfirmed', why: 'another change landed at the same moment and its bypass list isn’t visible', narrowings: [] };
  }
  const changed = sameMomentChange(read, theirs, written);
  return changed ? { status: 'changed', ...changed, narrowings: undoneNarrowings(read, theirs, written) } : { status: 'clear' };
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
  const any = change.removed.length > 0 || change.added.length > 0 || change.changed.length > 0;
  return any || copilotChanged ? { change, copilotChanged } : null;
}

/** What taking entries back did: those it removed or narrowed again, and anything it couldn't finish. */
interface TakeBack {
  applied: Narrowing[];
  /** Entries left as this app's write put them back, if any, and why. */
  left?: { narrowings: Narrowing[]; why: string };
  /** A take-back write replaced yet another change saved at the same moment, which isn't redone. */
  replacedAnother?: boolean;
}

/**
 * Takes back what this app's write undid: each entry someone else removed at the same moment is removed again, and
 * each one they narrowed is narrowed again, wherever it's still as the write left it. It never adds an entry or widens
 * one. Each of its writes is checked the same way, so one that undoes yet another change at the same moment is taken
 * back in turn, up to three writes. It runs to the end even after Stop, since it only takes away access the write gave
 * back. A write of it that may not have landed is checked like the first one, against every version since its read,
 * then made again from a fresh read.
 */
async function takeBack(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  narrowings: readonly Narrowing[],
  actorId: number,
  onWait: CallOptions['onWait'],
): Promise<TakeBack> {
  const call: CallOptions = { onWait };
  const result: TakeBack = { applied: [] };
  let pending = [...narrowings];
  let writes = 0;
  for (let attempt = 0; ; attempt += 1) {
    if (writes >= MAX_TAKE_BACKS) return { ...result, left: { narrowings: pending, why: 'the list kept changing at the same moment' } };
    let base: number;
    let current: BypassActor[] | undefined;
    try {
      await client.reserve(['GET', 'GET', 'PUT']);
      base = (await listRulesetHistory(client, scope, id, { ...call, reserved: true }))[0]?.version_id ?? 0;
      current = (await getRuleset(client, scope, id, { ...call, reserved: true })).bypass_actors;
    } catch (error) {
      if (await waitBeforeTakingBack(error, attempt, onWait)) continue;
      return { ...result, left: { narrowings: pending, why: `its bypass list couldn’t be read again (${describeError(error)})` } };
    }
    if (!current) return { ...result, left: { narrowings: pending, why: 'its bypass list isn’t visible to your account anymore' } };
    const next = withNarrowings(current, pending);
    if (next.applied.length === 0) return result;
    writes += 1;
    let saved: Ruleset;
    try {
      saved = await setRulesetBypassActors(client, scope, id, next.list, { ...call, reserved: true });
    } catch (error) {
      if (await waitBeforeTakingBack(error, attempt, onWait)) continue;
      if (!isOutcomeUncertain(error)) return { ...result, left: { narrowings: pending, why: describeError(error) } };
      // It may have landed, undoing a change saved since this read, so that's looked for before trying again.
      result.applied.push(...next.applied);
      try {
        const check = await interleaving(client, scope, id, base, current, next.list, actorId, NaN, call);
        pending = narrowest([...pending, ...(check.status === 'clear' ? [] : check.narrowings)]);
      } catch {
        return { ...result, left: { narrowings: pending, why: 'a write taking them back may have landed, and its history couldn’t be read to check it' } };
      }
      continue;
    }
    result.applied.push(...next.applied);
    let check: Interleaving;
    try {
      const savedAt = Date.parse(saved.updated_at ?? '');
      check = await interleaving(client, scope, id, base, current, saved.bypass_actors ?? next.list, actorId, savedAt, call);
    } catch (error) {
      return { ...result, left: { narrowings: [], why: `its history couldn’t be read to check that (${describeError(error)})` } };
    }
    if (check.status === 'clear') return result;
    if (check.status === 'changed') {
      const narrowed = new Set(check.narrowings.map((narrowing) => actorIdentity(narrowing.entry)));
      const others = check.change.added.length > 0 || check.change.changed.some((change) => !narrowed.has(actorIdentity(change.from)));
      const copilotTakenBack = check.narrowings.some((narrowing) => isCopilot(narrowing.entry));
      if (others || (check.copilotChanged && !copilotTakenBack)) result.replacedAnother = true;
    }
    pending = check.narrowings;
    if (pending.length === 0) return check.status === 'unconfirmed' ? { ...result, left: { narrowings: [], why: check.why } } : result;
  }
}

const waitBeforeTakingBack = (error: unknown, attempt: number, onWait: CallOptions['onWait']) =>
  waitToStartOver(error, attempt, MAX_RULESET_ATTEMPTS, {
    onWait,
    reason: 'GitHub rate limit reached. Waiting before reading the ruleset again.',
  });

const sentence = (note: string, index: number) => (index === 0 ? note : note.charAt(0).toUpperCase() + note.slice(1));
const describeActor = (actor: BypassActor) => (actor.actor_id === null ? actor.actor_type : `${actor.actor_type} ${actor.actor_id}`);
const them = (count: number) => (count === 1 ? 'it' : 'them');
const itWas = (count: number) => (count === 1 ? 'it was' : 'they were');
const actorList = (actors: readonly BypassActor[]) => listFormat.format(actors.map(describeActor));

/** What a take-back did, in sentences. `sameMoment`: the history showed the change this app's write undid. */
function takeBackNotes(taken: TakeBack, sameMoment: boolean): string[] {
  const notes: string[] = [];
  // One per entry, removal first; an entry still left as this app's write put it back is reported as left, not taken back.
  const leftIds = new Set(taken.left?.narrowings.map((narrowing) => actorIdentity(narrowing.entry)) ?? []);
  const byEntry = new Map<string, Narrowing>();
  for (const narrowing of taken.applied) {
    const identity = actorIdentity(narrowing.entry);
    const known = byEntry.get(identity);
    if (!leftIds.has(identity) && (!known || (known.to !== null && narrowing.to === null))) byEntry.set(identity, narrowing);
  }
  const applied = [...byEntry.values()];
  const removed = applied.filter((narrowing) => narrowing.to === null).map((narrowing) => narrowing.entry);
  const narrowed = applied.filter((narrowing) => narrowing.to !== null).map((narrowing) => narrowing.entry);
  if (sameMoment && removed.length > 0) {
    notes.push(
      `someone else removed ${actorList(removed)} at the same moment, and this save put ${them(removed.length)} back, so ${itWas(removed.length)} removed again.`,
    );
  }
  if (sameMoment && narrowed.length > 0) {
    notes.push(
      `someone else narrowed how ${actorList(narrowed)} can bypass it at the same moment, and this save widened that again, so ${itWas(narrowed.length)} narrowed again.`,
    );
  }
  if (!sameMoment && applied.length > 0) {
    const entries = applied.map((narrowing) => narrowing.entry);
    notes.push(
      `its history shows ${actorList(entries)} removed or narrowed since the list was read, so ${itWas(entries.length)} taken back in case this save had undone that.`,
    );
  }
  if (taken.left) {
    notes.push(
      taken.left.narrowings.length > 0
        ? `${actorList(taken.left.narrowings.map((narrowing) => narrowing.entry))} couldn’t be taken back: ${taken.left.why}.`
        : `taking that back couldn’t be confirmed: ${taken.left.why}.`,
    );
  }
  if (taken.replacedAnother) notes.push('another change landed while that was done, and was replaced.');
  return notes;
}

/**
 * Checks a bypass list write that landed, or may have (`savedAt` NaN), against the ruleset's history, and takes back
 * whatever it undid. Neither is cut short by Stop.
 */
async function settleWrite(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  base: number,
  read: readonly BypassActor[],
  written: readonly BypassActor[],
  actorId: number,
  savedAt: number,
  onWait: CallOptions['onWait'],
): Promise<{ check: Interleaving; taken: TakeBack | null }> {
  let check: Interleaving;
  try {
    check = await interleaving(client, scope, id, base, read, written, actorId, savedAt, { onWait });
  } catch (error) {
    check = { status: 'unconfirmed', why: `its history couldn’t be read (${describeError(error)})`, narrowings: [] };
  }
  const taken = check.status !== 'clear' && check.narrowings.length > 0 ? await takeBack(client, scope, id, check.narrowings, actorId, onWait) : null;
  return { check, taken };
}

/** A bypass list write, with what its follow-up found and took back. */
type BypassWrite =
  /** GitHub refused it, so nothing changed. */
  | { status: 'refused'; error: unknown }
  | { status: 'saved'; saved: Ruleset; check: Interleaving; taken: TakeBack | null }
  /** It may or may not have landed. */
  | { status: 'uncertain'; reason: string; taken: TakeBack | null };

/**
 * Writes a ruleset's bypass list, and never leaves it giving back access someone else took away at the same moment.
 * GitHub's write has no precondition, so once the write has landed, or may have, the history is checked and whatever
 * it undid is taken back before this returns (see takeBack). Every bypass list change goes through here.
 */
async function writeBypassList(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  base: number,
  read: readonly BypassActor[],
  next: readonly BypassActor[],
  actorId: number,
  call: CallOptions,
): Promise<BypassWrite> {
  let saved: Ruleset;
  try {
    saved = await setRulesetBypassActors(client, scope, id, next, { ...call, reserved: true });
  } catch (error) {
    // A cancelled request, or one whose connection dropped, may still have reached GitHub.
    const reason = isAbortError(error)
      ? 'the run was stopped while saving'
      : isOutcomeUncertain(error)
        ? 'the connection dropped while saving'
        : undefined;
    if (!reason) return { status: 'refused', error };
    const { taken } = await settleWrite(client, scope, id, base, read, next, actorId, NaN, call.onWait);
    return { status: 'uncertain', reason, taken };
  }
  const written = saved.bypass_actors ?? next;
  const { check, taken } = await settleWrite(client, scope, id, base, read, written, actorId, Date.parse(saved.updated_at ?? ''), call.onWait);
  return { status: 'saved', saved, check, taken };
}

/**
 * Adds or removes Copilot cloud agent on one ruleset. GitHub replaces the whole bypass list on every write and has no
 * conditional write, so this checks the ruleset's history instead: it notes the newest version, reads the list, and
 * writes, back to back on turns taken together. Any version saved between the one it read and its own write came from
 * someone else at the same moment, and this write undid it. What they removed or narrowed is then taken back at once,
 * so the write never leaves anyone with bypass access someone else had just taken away. What they added or widened
 * isn't redone, since that would give access: the ruleset is reported for review, naming it. A write stopped by a rate
 * limit starts over from a fresh read instead of being resent, and Stop is checked right before writing. Once a write
 * has landed, or may have, it's checked and taken back to the end, and stopping the run still reports it.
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
  // Requests after a write that landed, or may have, aren't cut short by Stop.
  const settle: CallOptions = { onWait: call.onWait };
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

  /** After a write that may have landed: says what the list holds now, and never writes the change again blindly. */
  const readBack = async (reason: string, taken: TakeBack | null): Promise<RulesetOutcome> => {
    let now: string | undefined;
    try {
      const current = (await getRuleset(client, scope, summary.id, settle)).bypass_actors;
      if (current) now = `${COPILOT_CLOUD_AGENT} ${current.some(isCopilot) ? 'is' : 'isn’t'} on its bypass list now`;
    } catch {
      // Reported without the list's current state.
    }
    const notes = taken ? takeBackNotes(taken, false).map((note) => sentence(note, 1)) : [];
    return {
      name,
      result: 'unconfirmed',
      reason: `${reason}, and ${now ?? 'its bypass list couldn’t be read back'}`,
      ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
    };
  };

  const reported = (check: Interleaving, taken: TakeBack | null): RulesetOutcome => {
    if (check.status === 'clear') return { name, result: done };
    const notes: string[] = [];
    let needsReview = false;
    if (check.status === 'unconfirmed') {
      notes.push(`${check.why}, so whether anyone else changed the list at the same moment couldn’t be confirmed.`);
      needsReview = true;
    } else {
      const narrowed = new Set(check.narrowings.map((narrowing) => actorIdentity(narrowing.entry)));
      const { added } = check.change;
      const changed = check.change.changed.filter((change) => !narrowed.has(actorIdentity(change.from))).map((change) => change.to);
      if (added.length > 0) {
        notes.push(
          `someone else added ${actorList(added)} at the same moment, and this save replaced that. Adding ${them(added.length)} back would give access, so ${itWas(added.length)} left off.`,
        );
        needsReview = true;
      }
      if (changed.length > 0) {
        notes.push(
          `someone else changed how ${actorList(changed)} can bypass it at the same moment, and this save set that back. Widening it again would give access, so it was left as it is.`,
        );
        needsReview = true;
      }
      if (check.copilotChanged) {
        notes.push(`someone else changed ${COPILOT_CLOUD_AGENT}’s own entry at the same moment, and this save replaced their change.`);
        needsReview = true;
      }
    }
    if (taken) {
      notes.push(...takeBackNotes(taken, check.status === 'changed'));
      if (taken.left || taken.replacedAnother) needsReview = true;
    }
    if (needsReview) notes.push('check its bypass list and history.');
    return {
      name,
      result: done,
      ...(notes.length > 0 ? { note: notes.map(sentence).join(' ') } : {}),
      ...(needsReview ? { needsReview } : {}),
    };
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
    const write = await writeBypassList(client, scope, summary.id, base, read, next, actorId, call);
    if (write.status === 'refused') {
      // GitHub refused the write, so nothing changed: read again rather than resend this list.
      if (await waitAfterRateLimit(write.error, attempt, call)) continue;
      return { name, result: 'failed', reason: describeError(write.error) };
    }
    if (write.status === 'uncertain') return readBack(write.reason, write.taken);
    if (write.saved.bypass_actors && write.saved.bypass_actors.some(isCopilot) !== enabled) {
      const notes = write.taken ? takeBackNotes(write.taken, write.check.status === 'changed').map((note) => sentence(note, 1)) : [];
      const kept = `GitHub ${enabled ? 'didn’t keep' : 'kept'} ${COPILOT_CLOUD_AGENT} on the bypass list.`;
      return { name, result: 'failed', reason: [kept, ...notes].join(' ') };
    }
    return reported(write.check, write.taken);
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
  for (const outcome of unconfirmed) {
    parts.push(`Couldn’t confirm whether “${outcome.name}” changed: ${outcome.reason}.${outcome.note ? ` ${outcome.note}` : ''}`);
  }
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
