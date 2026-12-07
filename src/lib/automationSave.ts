import { type GitHubClient, isAbortError } from '../api/client';
import { type CallOptions, getAutomation, listAutomationRevisions, updateAutomation } from '../api/github';
import { sleep, waitToStartOver } from '../api/retry';
import type { Automation, AutomationPayload, AutomationRevision, Repository } from '../api/types';
import { type AutomationDraft, differingFields, draftFromAutomation, holdsValues, storedDifferences } from './draft';

export type EditSave =
  /** Someone else changed fields this edit also changes after the editor opened. Nothing was written. */
  | { status: 'stale'; latest: AutomationDraft }
  | { status: 'saved'; automation: Automation; concurrent: ConcurrentSave | null };

/** Another save that landed at the same moment as this one. */
export type ConcurrentSave =
  /** The automation before their save and after it, and the fields this save then replaced. */
  | { status: 'replaced'; before: AutomationDraft; theirs: AutomationDraft; fields: (keyof AutomationPayload)[] }
  | { status: 'unconfirmed'; why: string };

const MAX_ATTEMPTS = 3;
const HISTORY_READS = 3;
const HISTORY_READ_GAP_MS = 1_000;

/**
 * Saves an edit without undoing anyone else's. GitHub's update has no conditional write, so right before writing it
 * reads the automation again, back to back with the write on turns taken together, and stops if any field this edit
 * sends was changed by someone else since the editor opened (an update replaces those fields whole, triggers included).
 * After writing, any revision between the one that read showed and this save's own came from someone else at the same
 * moment; it's reported with the fields this save replaced.
 */
export async function saveAutomationEdit(
  client: GitHubClient,
  repo: Repository,
  automationId: string,
  original: AutomationDraft,
  payload: AutomationPayload,
  actorId: number,
  call: CallOptions = {},
): Promise<EditSave> {
  const owner = repo.owner.login;
  const sending = Object.keys(payload) as (keyof AutomationPayload)[];
  for (let attempt = 0; ; attempt += 1) {
    await client.reserve(['GET', 'PATCH'], call.waitSignal ?? call.signal);
    let read: Automation;
    let automation: Automation;
    try {
      read = await getAutomation(client, owner, repo.name, automationId, { ...call, reserved: true });
      const current = draftFromAutomation(read);
      if (differingFields(original, current).some((field) => sending.includes(field))) {
        return { status: 'stale', latest: current };
      }
      automation = await updateAutomation(client, owner, repo.name, automationId, payload, { ...call, reserved: true });
    } catch (error) {
      if (isAbortError(error)) throw error;
      const reason = 'GitHub rate limit reached. Waiting before reading the automation again.';
      if (await waitToStartOver(error, attempt, MAX_ATTEMPTS, { signal: call.waitSignal ?? call.signal, onWait: call.onWait, reason })) {
        continue;
      }
      throw error;
    }
    const concurrent = await concurrentSave(client, repo, automationId, read.updated_at, automation, sending, actorId, call);
    return { status: 'saved', automation, concurrent };
  }
}

/**
 * GitHub stamps each revision with the exact time it gave the automation, so the revision the read showed and this
 * save's own are found by those times. This save's must also be by this user and hold what it sent; the same account
 * saving from somewhere else counts as someone else. The history may lag the save, so it's read up to three times, a
 * second apart.
 */
async function concurrentSave(
  client: GitHubClient,
  repo: Repository,
  automationId: string,
  readAt: string | undefined,
  saved: Automation,
  sending: readonly (keyof AutomationPayload)[],
  actorId: number,
  call: CallOptions,
): Promise<ConcurrentSave | null> {
  if (!readAt || !saved.updated_at) return { status: 'unconfirmed', why: 'GitHub didn’t say when the automation was saved' };
  const stopped: ConcurrentSave = { status: 'unconfirmed', why: 'checking its revision history was stopped' };
  for (let reads = 1; ; reads += 1) {
    let revisions: AutomationRevision[];
    try {
      revisions = await listAutomationRevisions(client, repo.owner.login, repo.name, automationId, call);
    } catch (error) {
      return isAbortError(error) ? stopped : { status: 'unconfirmed', why: 'its revision history couldn’t be read' };
    }
    const start = revisions.find((revision) => revision.changed_at === readAt);
    const matches = revisions.filter((revision) => isThisSave(revision, saved, sending, actorId));
    if (matches.length > 1) return { status: 'unconfirmed', why: 'more than one save matching this one is in its revision history' };
    const [ours] = matches;
    if (start && ours) return replacedBetween(revisions, start, ours, sending);
    if (reads >= HISTORY_READS) {
      return {
        status: 'unconfirmed',
        why: ours ? 'the version this save started from isn’t in its revision history' : 'this save isn’t in its revision history yet',
      };
    }
    try {
      await sleep(HISTORY_READ_GAP_MS, call.waitSignal ?? call.signal);
    } catch (error) {
      if (isAbortError(error)) return stopped;
      throw error;
    }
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

/** Any revision between `start` and this save's own came from someone else, the same account elsewhere included. */
export function replacedBetween(
  revisions: readonly AutomationRevision[],
  start: AutomationRevision,
  ours: AutomationRevision,
  sending: readonly (keyof AutomationPayload)[],
): ConcurrentSave | null {
  // Newest first, so the first is the revision this save replaced.
  const [replaced] = revisions.filter((revision) => revision.revision_number < ours.revision_number);
  if (!replaced || replaced.revision_number <= start.revision_number) return null;
  if (!start.snapshot || !replaced.snapshot) return { status: 'unconfirmed', why: 'another save landed at the same moment' };
  // Revision against revision, since a revision can store settings differently from the automation GitHub returns.
  const before = draftFromAutomation(start.snapshot);
  const theirs = draftFromAutomation(replaced.snapshot);
  // A field counts when they changed it and this save then set something else, not when both saved the same value.
  const replacedByThisSave = new Set(ours.snapshot ? storedDifferences(theirs, draftFromAutomation(ours.snapshot)) : []);
  const fields = storedDifferences(before, theirs).filter((field) => sending.includes(field) && replacedByThisSave.has(field));
  return fields.length > 0 ? { status: 'replaced', before, theirs, fields } : null;
}
