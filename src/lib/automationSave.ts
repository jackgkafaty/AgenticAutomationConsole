import { type GitHubClient, isAbortError, isOutcomeUncertain } from '../api/client';
import { describeError } from '../api/errors';
import { type CallOptions, getAutomation, listAutomationRevisions, updateAutomation } from '../api/github';
import { sleep, waitToStartOver } from '../api/retry';
import type { Automation, AutomationPayload, AutomationRevision, Repository } from '../api/types';
import {
  type AutomationDraft,
  buildUpdatePayload,
  differingFields,
  draftFromAutomation,
  editConflicts,
  holdsValues,
  type Restriction,
  restrictionsBetween,
  storedDifferences,
  withRestrictions,
} from './draft';

export type EditSave =
  /** Someone else changed a field or trigger setting this edit also changes, after the editor opened. Nothing was written. */
  | { status: 'stale'; latest: AutomationDraft }
  | {
      status: 'saved';
      automation: Automation;
      /** The automation as this save found it, when someone else had changed it since the editor opened. Theirs stayed. */
      kept: AutomationDraft | null;
      concurrent: ConcurrentSave | null;
      restored: Restored | null;
    }
  /** The connection dropped while saving, so whether the edit landed isn't known. */
  | { status: 'uncertain'; why: string; restored: Restored | null };

/** Another save that landed at the same moment as this one. */
export type ConcurrentSave =
  /** The automation before their save and after it, and the fields this save then replaced. */
  | { status: 'replaced'; before: AutomationDraft; theirs: AutomationDraft; fields: (keyof AutomationPayload)[] }
  | { status: 'unconfirmed'; why: string };

/** Restrictions someone else saved at the same moment, which this save undid, made again. */
export interface Restored {
  applied: Restriction[];
  /** Restrictions that couldn't be made again, if any, and why. */
  left?: { restrictions: Restriction[]; why: string };
  /** Making them again replaced yet another save at the same moment, which isn't redone. */
  replacedAnother?: boolean;
}

const MAX_ATTEMPTS = 3;
const HISTORY_READS = 3;
const HISTORY_READ_GAP_MS = 1_000;
/** How many writes making restrictions again may take while other saves keep landing at the same moment. */
const MAX_RESTORES = 3;

/**
 * Saves an edit without undoing anyone else's. GitHub's update has no conditional write, so right before writing it
 * reads the automation again, back to back with the write on turns taken together. If someone else changed a field or
 * trigger setting this edit also changes since the editor opened, it stops. Otherwise it sends this edit's changes made
 * to that fresh read (see buildUpdatePayload), so everything else they changed stays.
 *
 * A save can still land in the moment between that read and this write, and an update replaces triggers and tools
 * whole. So afterwards, any revision between the one the read showed and this save's own came from someone else at the
 * same moment. Whatever they took away or narrowed is made again at once, so the save never leaves the automation with
 * a permission someone else had just removed; their other changes this save replaced are reported. That follow-up
 * isn't cut short by Stop, since it only takes access away.
 */
export async function saveAutomationEdit(
  client: GitHubClient,
  repo: Repository,
  automationId: string,
  original: AutomationDraft,
  next: AutomationDraft,
  actorId: number,
  call: CallOptions = {},
): Promise<EditSave> {
  const owner = repo.owner.login;
  const settle: CallOptions = { onWait: call.onWait };
  for (let attempt = 0; ; attempt += 1) {
    await client.reserve(['GET', 'PATCH'], call.waitSignal ?? call.signal);
    let read: Automation;
    try {
      read = await getAutomation(client, owner, repo.name, automationId, { ...call, reserved: true });
    } catch (error) {
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      throw error;
    }
    const latest = draftFromAutomation(read);
    if (editConflicts(original, next, latest).length > 0) return { status: 'stale', latest };
    const kept = differingFields(original, latest).length > 0 ? latest : null;
    const payload = buildUpdatePayload(original, next, latest);
    const sending = Object.keys(payload) as (keyof AutomationPayload)[];
    if (sending.length === 0) return { status: 'saved', automation: read, kept, concurrent: null, restored: null };

    let automation: Automation;
    try {
      automation = await updateAutomation(client, owner, repo.name, automationId, payload, { ...call, reserved: true });
    } catch (error) {
      if (isAbortError(error) || isOutcomeUncertain(error)) {
        // It may have landed and undone a restriction saved at the same moment: any made since the read is made again.
        const window = await sameMomentSaves(client, repo, automationId, read.updated_at, null, sending, actorId, settle);
        const restrictions = restrictionsIn(window);
        const restored = restrictions.length > 0 ? await restoreRestrictions(client, repo, automationId, restrictions, actorId, call.onWait) : null;
        const why = isAbortError(error) ? 'Saving was stopped before GitHub answered.' : describeError(error, 'automations');
        return { status: 'uncertain', why, restored: restored && withoutAutomation(restored) };
      }
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      throw error;
    }
    const window = await sameMomentSaves(client, repo, automationId, read.updated_at, automation, sending, actorId, settle);
    const restrictions = restrictionsIn(window);
    const restored = restrictions.length > 0 ? await restoreRestrictions(client, repo, automationId, restrictions, actorId, call.onWait) : null;
    const concurrent: ConcurrentSave | null =
      window.status === 'found'
        ? replacedBetween(window.revisions, window.start, window.ours, sending, restored?.applied ?? [])
        : { status: 'unconfirmed', why: window.why };
    return {
      status: 'saved',
      automation: restored?.automation ?? automation,
      kept,
      concurrent,
      restored: restored && withoutAutomation(restored),
    };
  }
}

const waitAfterRateLimit = (error: unknown, attempt: number, call: CallOptions) =>
  !isAbortError(error) &&
  waitToStartOver(error, attempt, MAX_ATTEMPTS, {
    signal: call.waitSignal ?? call.signal,
    onWait: call.onWait,
    reason: 'GitHub rate limit reached. Waiting before reading the automation again.',
  });

/** What making restrictions again did, for the result: each once, and none both made again and left. */
const withoutAutomation = ({ applied, left, replacedAnother }: Restored): Restored => {
  const stillLeft = new Set(left?.restrictions.map(restrictionKey));
  return {
    applied: uniqueRestrictions(applied).filter((restriction) => !stillLeft.has(restrictionKey(restriction))),
    ...(left ? { left } : {}),
    ...(replacedAnother ? { replacedAnother } : {}),
  };
};

/** The revision history around a save: the revision its read showed (`start`), and its own (`ours`) when found. */
type Window =
  | { status: 'found'; revisions: AutomationRevision[]; start: AutomationRevision; ours: AutomationRevision }
  | { status: 'unconfirmed'; why: string; revisions: AutomationRevision[]; start?: AutomationRevision };

/**
 * GitHub stamps each revision with the exact time it gave the automation, so the revision the read showed and this
 * save's own are found by those times. This save's must also be by this user and hold what it sent; the same account
 * saving from somewhere else counts as someone else. The history may lag the save, so it's read up to three times, a
 * second apart. `saved` is null when the save may not have landed: then only the revisions are read.
 */
async function sameMomentSaves(
  client: GitHubClient,
  repo: Repository,
  automationId: string,
  readAt: string | undefined,
  saved: Automation | null,
  sending: readonly (keyof AutomationPayload)[],
  actorId: number,
  call: CallOptions,
): Promise<Window> {
  if (!readAt) return { status: 'unconfirmed', why: 'GitHub didn’t say when the automation was saved', revisions: [] };
  for (let reads = 1; ; reads += 1) {
    let revisions: AutomationRevision[];
    try {
      revisions = await listAutomationRevisions(client, repo.owner.login, repo.name, automationId, call);
    } catch {
      return { status: 'unconfirmed', why: 'its revision history couldn’t be read', revisions: [] };
    }
    const start = revisions.find((revision) => revision.changed_at === readAt);
    const matches = saved ? revisions.filter((revision) => isThisSave(revision, saved, sending, actorId)) : [];
    if (matches.length > 1) {
      return { status: 'unconfirmed', why: 'more than one save matching this one is in its revision history', revisions, start };
    }
    const [ours] = matches;
    if (start && ours) return { status: 'found', revisions, start, ours };
    if (reads >= HISTORY_READS) {
      const why = !saved
        ? 'whether it saved isn’t known'
        : ours
          ? 'the version this save started from isn’t in its revision history'
          : 'this save isn’t in its revision history yet';
      return { status: 'unconfirmed', why, revisions, start };
    }
    await sleep(HISTORY_READ_GAP_MS);
  }
}

/** Whether a revision is this save: stamped with its exact time, by this user, and holding the values it sent. */
export function isThisSave(
  revision: AutomationRevision,
  saved: Automation,
  sending: readonly (keyof AutomationPayload)[],
  actorId: number,
): boolean {
  return (
    saved.updated_at !== undefined &&
    revision.changed_at === saved.updated_at &&
    revision.editor_id === actorId &&
    revision.snapshot !== undefined &&
    holdsValues(draftFromAutomation(revision.snapshot), draftFromAutomation(saved), sending)
  );
}

const restrictionKey = (restriction: Restriction) =>
  [restriction.kind, 'trigger' in restriction ? restriction.trigger : '', 'field' in restriction ? restriction.field : '', 'tool' in restriction ? restriction.tool : ''].join(':');
const uniqueRestrictions = (restrictions: readonly Restriction[]) => [
  ...new Map(restrictions.map((restriction) => [restrictionKey(restriction), restriction])).values(),
];

/**
 * What revisions after `start` took away or narrowed, which a save that started from `start` may have undone. With the
 * save's own revision (`ours`), only the revisions before it count. Without it, all of them do, the save's own
 * included, since making a restriction again where it's already in place changes nothing.
 */
export function restrictionsSince(
  revisions: readonly AutomationRevision[],
  start: AutomationRevision,
  ours?: AutomationRevision,
): Restriction[] {
  if (!start.snapshot) return [];
  const before = draftFromAutomation(start.snapshot);
  const found = new Map<string, Restriction>();
  for (const revision of revisions) {
    if (revision.revision_number <= start.revision_number || !revision.snapshot) continue;
    if (ours && revision.revision_number >= ours.revision_number) continue;
    for (const restriction of restrictionsBetween(before, draftFromAutomation(revision.snapshot))) {
      if (!found.has(restrictionKey(restriction))) found.set(restrictionKey(restriction), restriction);
    }
  }
  return [...found.values()];
}

const restrictionsIn = (window: Window) =>
  window.start ? restrictionsSince(window.revisions, window.start, window.status === 'found' ? window.ours : undefined) : [];

/**
 * Any revision between `start` and this save's own came from someone else, the same account elsewhere included. Reports
 * the fields they changed that this save replaced, apart from restrictions it undid that were made again (`madeAgain`).
 */
export function replacedBetween(
  revisions: readonly AutomationRevision[],
  start: AutomationRevision,
  ours: AutomationRevision,
  sending: readonly (keyof AutomationPayload)[],
  madeAgain: readonly Restriction[] = [],
): ConcurrentSave | null {
  // Newest first, so the first is the revision this save replaced.
  const [replaced] = revisions.filter((revision) => revision.revision_number < ours.revision_number);
  if (!replaced || replaced.revision_number <= start.revision_number) return null;
  if (!start.snapshot || !replaced.snapshot) return { status: 'unconfirmed', why: 'another save landed at the same moment' };
  // Revision against revision, since a revision can store settings differently from the automation GitHub returns.
  const before = draftFromAutomation(start.snapshot);
  const theirs = draftFromAutomation(replaced.snapshot);
  const left = ours.snapshot ? withRestrictions(draftFromAutomation(ours.snapshot), madeAgain).draft : undefined;
  // A field counts when they changed it and this save then set something else, not when both saved the same value.
  const replacedByThisSave = new Set(left ? storedDifferences(theirs, left) : []);
  const fields = storedDifferences(before, theirs).filter((field) => sending.includes(field) && replacedByThisSave.has(field));
  return fields.length > 0 ? { status: 'replaced', before, theirs, fields } : null;
}

/**
 * Makes each restriction again where it's no longer in place: a trigger or tool removed again, a trigger's permissions
 * narrowed again, write access required again, or the automation turned off again. It never adds or widens anything.
 * Each of its writes is checked the same way, up to three, and one that may not have landed is made again from a fresh
 * read, since repeating it is harmless.
 */
async function restoreRestrictions(
  client: GitHubClient,
  repo: Repository,
  automationId: string,
  restrictions: readonly Restriction[],
  actorId: number,
  onWait: CallOptions['onWait'],
): Promise<Restored & { automation?: Automation }> {
  const owner = repo.owner.login;
  const call: CallOptions = { onWait };
  const result: Restored & { automation?: Automation } = { applied: [] };
  let pending = [...restrictions];
  let writes = 0;
  for (let attempt = 0; ; attempt += 1) {
    if (writes >= MAX_RESTORES) return { ...result, left: { restrictions: pending, why: 'it kept changing at the same moment' } };
    let read: Automation;
    try {
      await client.reserve(['GET', 'PATCH']);
      read = await getAutomation(client, owner, repo.name, automationId, { ...call, reserved: true });
    } catch (error) {
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      return { ...result, left: { restrictions: pending, why: `it couldn’t be read again (${describeError(error, 'automations')})` } };
    }
    const current = draftFromAutomation(read);
    const next = withRestrictions(current, pending);
    const payload = buildUpdatePayload(current, next.draft);
    const sending = Object.keys(payload) as (keyof AutomationPayload)[];
    if (next.applied.length === 0 || sending.length === 0) return { ...result, automation: read };
    writes += 1;
    let saved: Automation;
    try {
      saved = await updateAutomation(client, owner, repo.name, automationId, payload, { ...call, reserved: true });
    } catch (error) {
      if (await waitAfterRateLimit(error, attempt, call)) continue;
      if (!isOutcomeUncertain(error)) return { ...result, left: { restrictions: pending, why: describeError(error, 'automations') } };
      // It may have landed, undoing a restriction saved since this read, so that's looked for before trying again.
      result.applied.push(...next.applied);
      const window = await sameMomentSaves(client, repo, automationId, read.updated_at, null, sending, actorId, call);
      if (!window.start) {
        return { ...result, left: { restrictions: pending, why: 'a write making them again may have landed, and its revision history couldn’t be checked' } };
      }
      pending = uniqueRestrictions([...pending, ...restrictionsIn(window)]);
      continue;
    }
    result.applied.push(...next.applied);
    result.automation = saved;
    const window = await sameMomentSaves(client, repo, automationId, read.updated_at, saved, sending, actorId, call);
    pending = restrictionsIn(window);
    if (window.status === 'found' && replacedBetween(window.revisions, window.start, window.ours, sending, pending)) {
      result.replacedAnother = true;
    }
    if (pending.length === 0) return window.status === 'unconfirmed' ? { ...result, left: { restrictions: [], why: window.why } } : result;
  }
}
