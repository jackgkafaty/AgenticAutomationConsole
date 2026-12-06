import { type GitHubClient, isAbortError } from '../api/client';
import { type CallOptions, getAutomation, listAutomationRevisions, updateAutomation } from '../api/github';
import { waitToStartOver } from '../api/retry';
import type { Automation, AutomationPayload, AutomationRevision, Repository } from '../api/types';
import { type AutomationDraft, changedFields, draftFromAutomation } from './draft';

export type EditSave =
  /** Someone else changed fields this edit also changes after the editor opened. Nothing was written. */
  | { status: 'stale'; latest: AutomationDraft }
  | { status: 'saved'; automation: Automation; concurrent: ConcurrentSave | null };

/** Another save that landed at the same moment as this one. */
export type ConcurrentSave =
  /** Their version of the fields this save then replaced. */
  | { status: 'replaced'; theirs: AutomationDraft; fields: (keyof AutomationPayload)[] }
  | { status: 'unconfirmed'; why: string };

const MAX_ATTEMPTS = 3;

// Revisions don't record continuous history, and leave the actor requirement at false when it was never set.
function comparable(draft: AutomationDraft): AutomationDraft {
  return {
    ...draft,
    continuousHistory: false,
    actorRequirement: draft.actorRequirement === 'default' ? 'not-required' : draft.actorRequirement,
  };
}

/**
 * Saves an edit without undoing anyone else's. GitHub's update has no conditional write, so right before writing it
 * reads the automation again, back to back with the write on turns taken together, and stops if someone else changed
 * any field this edit sends since the editor opened (an update replaces those fields whole, triggers included). After
 * writing, any revision saved between the one it read and its own came from someone else at the same moment; it's
 * reported with the fields this save replaced.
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
    await client.reserve(['GET', 'GET', 'PATCH'], call.waitSignal ?? call.signal);
    let base: AutomationRevision | undefined;
    let automation: Automation;
    try {
      // The newest revision first: a save landing between these two reads can only look like a conflict.
      base = (await listAutomationRevisions(client, owner, repo.name, automationId, { ...call, reserved: true }))[0];
      const current = draftFromAutomation(await getAutomation(client, owner, repo.name, automationId, { ...call, reserved: true }));
      if (changedFields(original, current).some((field) => sending.includes(field))) {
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
    return { status: 'saved', automation, concurrent: await concurrentSave(client, repo, automationId, base, original, sending, actorId, call) };
  }
}

async function concurrentSave(
  client: GitHubClient,
  repo: Repository,
  automationId: string,
  base: AutomationRevision | undefined,
  original: AutomationDraft,
  sending: readonly (keyof AutomationPayload)[],
  actorId: number,
  call: CallOptions,
): Promise<ConcurrentSave | null> {
  let revisions: AutomationRevision[];
  try {
    revisions = await listAutomationRevisions(client, repo.owner.login, repo.name, automationId, call);
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { status: 'unconfirmed', why: 'its revision history couldn’t be read' };
  }
  const newer = revisions.filter((revision) => revision.revision_number > (base?.revision_number ?? 0));
  const ours = newer.find((revision) => revision.editor_id === actorId);
  if (!ours) return { status: 'unconfirmed', why: 'this save isn’t in its revision history yet' };
  const theirs = newer.find((revision) => revision.revision_number < ours.revision_number);
  if (!theirs) return null;
  if (!theirs.snapshot) return { status: 'unconfirmed', why: 'another save landed at the same moment' };
  const theirDraft = draftFromAutomation(theirs.snapshot);
  const fields = changedFields(comparable(original), comparable(theirDraft)).filter((field) => sending.includes(field));
  return fields.length > 0 ? { status: 'replaced', theirs: theirDraft, fields } : null;
}
