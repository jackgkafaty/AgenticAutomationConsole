import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, SyncIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useState } from 'react';
import { describeError } from '../../api/errors';
import { getAutomation } from '../../api/github';
import type { Automation, AutomationPayload } from '../../api/types';
import { AutomationForm } from '../../components/automation/AutomationForm';
import { CopilotBypassPanel } from '../../components/automation/CopilotBypassPanel';
import { useRepoCapabilities } from '../../components/automation/hooks';
import { Button } from '../../components/ui/Button';
import { Callout, Skeleton } from '../../components/ui/Feedback';
import { ActionBar, CodeBlock, Disclosure, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import { type ConcurrentSave, type Restored, saveAutomationEdit } from '../../lib/automationSave';
import {
  type AutomationDraft,
  buildUpdatePayload,
  type ChangeRow,
  describeChanges,
  describeRestriction,
  draftFromAutomation,
  validateDraft,
} from '../../lib/draft';
import {
  COPILOT_CLOUD_AGENT,
  type CopilotBypassResult,
  newCopilotBypassOptions,
  readCopilotBypass,
  type RulesetBypass,
  setCopilotBypass,
} from '../../lib/copilotBypass';
import { cx, plural } from '../../lib/format';
import type { ListedAutomation } from '../../lib/inventory';
import { humanize } from '../../lib/triggers';
import { useModelCatalog } from '../../state/modelCatalog';
import { useSession } from '../../state/session';
import styles from '../pages.module.scss';

const STEPS = ['Edit', 'Review'];

type LoadState = { status: 'loading' } | { status: 'ready' } | { status: 'error'; message: string };

type BypassRead = { status: 'loading' } | { status: 'ready'; rulesets: RulesetBypass[] } | { status: 'error'; message: string };

const listFormat = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const names = (rulesets: readonly RulesetBypass[]) => listFormat.format(rulesets.map((ruleset) => `“${ruleset.name}”`));

/** Where Copilot cloud agent stands on the repository's own rulesets, in a sentence. */
function bypassStatus(rulesets: readonly RulesetBypass[]): string {
  const own = rulesets.filter((ruleset) => ruleset.sourceType === 'Repository');
  const inherited = rulesets.length - own.length;
  if (own.length === 0) return inherited > 0 ? 'Only organization or enterprise rulesets apply here.' : '';
  const on = own.filter((ruleset) => ruleset.copilot === true);
  const off = own.filter((ruleset) => ruleset.copilot === false);
  const unread = own.length - on.length - off.length;
  const parts: string[] = [];
  if (on.length > 0 && off.length > 0) parts.push(`${COPILOT_CLOUD_AGENT} is on the bypass list of ${names(on)}, but not ${names(off)}.`);
  else if (on.length > 0) parts.push(`${COPILOT_CLOUD_AGENT} is on the bypass list of ${names(on)}.`);
  else if (off.length > 0) parts.push(`${COPILOT_CLOUD_AGENT} isn’t on the bypass list of ${names(off)}.`);
  if (unread > 0) parts.push(`${plural(unread, 'ruleset’s bypass list needs', 'rulesets’ bypass lists need')} admin access to read.`);
  return parts.join(' ');
}

type SaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  /**
   * `automation` is null when only the Copilot cloud agent bypass changed. `kept`: the automation as the save found it,
   * when someone else had changed it since the editor opened.
   */
  | {
      status: 'saved';
      automation: Automation | null;
      kept: AutomationDraft | null;
      concurrent: ConcurrentSave | null;
      restored: Restored | null;
    }
  /** Someone else changed settings this edit also changes after it opened, so nothing was saved. */
  | { status: 'stale'; latest: AutomationDraft }
  /** The connection dropped while saving, so whether it saved isn't known. */
  | { status: 'uncertain'; why: string; restored: Restored | null }
  | { status: 'error'; message: string };

const FIELD_LABELS: Record<keyof AutomationPayload, string> = {
  name: 'name',
  prompt: 'prompt',
  enabled: 'status',
  type: 'type',
  triggers: 'triggers',
  model: 'model',
  reasoning_effort: 'reasoning effort',
  tools: 'tools',
  require_actor_write_permission: 'who can trigger runs',
  continuous_history: 'continuous history',
};

const fieldList = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

function ChangeTable({ rows, className }: { rows: readonly ChangeRow[]; className?: string }) {
  return (
    <div className={cx(styles.tableBox, className)}>
      <table className={styles.changeTable}>
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Before</th>
            <th scope="col">After</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.field}>
              <td>{row.field}</td>
              <td>{row.before}</td>
              <td>{row.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Changes one automation, opened from the automations list. Only the changed fields are sent. */
export function EditFlow({
  item,
  onExit,
  onSaved,
}: {
  item: ListedAutomation;
  onExit: () => void;
  onSaved: (automation: Automation) => void;
}) {
  const { session, setBusy, protection } = useSession();
  const { client } = session;
  const org = session.org.login;
  const { automation, repo } = item;
  const [step, setStep] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [original, setOriginal] = useState<AutomationDraft | null>(null);
  const [draft, setDraft] = useState<AutomationDraft | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [save, setSave] = useState<SaveState>({ status: 'idle' });
  // The switch starts where Copilot cloud agent stands now: on when it's on every one of the repository's rulesets.
  const [bypassRead, setBypassRead] = useState<BypassRead>({ status: 'loading' });
  const [bypassReadKey, setBypassReadKey] = useState(0);
  const [bypass, setBypass] = useState(false);
  const [bypassBaseline, setBypassBaseline] = useState(false);
  const [bypassOrganization, setBypassOrganization] = useState(false);
  const [bypassEnterprise, setBypassEnterprise] = useState(false);
  const [bypassResult, setBypassResult] = useState<CopilotBypassResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    readCopilotBypass(client, repo, { signal: controller.signal }).then(
      (rulesets) => {
        const own = rulesets.filter((ruleset) => ruleset.sourceType === 'Repository');
        const onEvery = own.length > 0 && own.every((ruleset) => ruleset.copilot === true);
        setBypassRead({ status: 'ready', rulesets });
        setBypass(onEvery);
        setBypassBaseline(onEvery);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setBypassRead({ status: 'error', message: describeError(error) });
      },
    );
    return () => controller.abort();
  }, [client, repo, bypassReadKey]);

  const { ensure: ensureProtection } = protection;
  useEffect(() => {
    const cancel = ensureProtection([repo], { first: true });
    return cancel;
  }, [ensureProtection, repo]);
  const protectionStatus = protection.statuses.get(repo.id);
  const rulesets = bypassRead.status === 'ready' ? bypassRead.rulesets : [];
  const ownRulesets = rulesets.filter((ruleset) => ruleset.sourceType === 'Repository');
  const bypassAvailable = rulesets.length > 0;
  // Saving changes the bypass when the switch moved, or when it's on and organization or enterprise rulesets are ticked.
  const bypassAction = bypassAvailable && (bypass !== bypassBaseline || (bypass && (bypassOrganization || bypassEnterprise)));

  const capabilities = useRepoCapabilities(client, repo.full_name);
  const models = useModelCatalog(client, org);
  // An automation already on a disabled model can still be edited; only switching to one is blocked.
  const modelChanged = Boolean(draft && original && draft.model !== original.model);
  const validation = useMemo(
    () =>
      draft
        ? validateDraft(draft, {
            triggerDefinitions: capabilities.triggers,
            models: models.options,
            disabledModels: modelChanged ? models.disabled : [],
            requireKnownTriggers: false,
          })
        : null,
    [draft, capabilities.triggers, models.options, models.disabled, modelChanged],
  );

  useEffect(() => {
    setBusy(save.status === 'saving');
  }, [save.status, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  // Editing starts from the automation as GitHub has it now, including its prompt, which the list doesn't carry.
  useEffect(() => {
    const controller = new AbortController();
    getAutomation(client, repo.owner.login, repo.name, automation.id, { signal: controller.signal }).then(
      (current) => {
        const loaded = draftFromAutomation(current);
        setOriginal(loaded);
        setDraft(loaded);
        setLoad({ status: 'ready' });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setLoad({ status: 'error', message: describeError(error, 'automations') });
      },
    );
    return () => controller.abort();
  }, [client, repo.owner.login, repo.name, automation.id, attempt]);

  const retry = () => {
    setLoad({ status: 'loading' });
    setAttempt((count) => count + 1);
  };

  const triggerTitle = (id: string) => capabilities.triggers?.find((trigger) => trigger.id === id)?.title ?? humanize(id);
  const changes = original && draft ? describeChanges(original, draft, { triggerTitle, models: models.options }) : [];
  const payload = original && draft ? buildUpdatePayload(original, draft) : {};

  const canSave = changes.length > 0 || bypassAction;

  /** Saves the changes first, then adds Copilot cloud agent to, or removes it from, the rulesets' bypass list. */
  const saveChanges = async () => {
    if (!canSave || !original || !draft) return;
    setSave({ status: 'saving' });
    setBypassResult(null);
    let updated: Automation | null = null;
    let kept: AutomationDraft | null = null;
    let concurrent: ConcurrentSave | null = null;
    let restored: Restored | null = null;
    if (changes.length > 0) {
      try {
        const result = await saveAutomationEdit(client, repo, automation.id, original, draft, session.user.id);
        if (result.status === 'stale') {
          setSave({ status: 'stale', latest: result.latest });
          return;
        }
        if (result.status === 'uncertain') {
          setSave({ status: 'uncertain', why: result.why, restored: result.restored });
          return;
        }
        updated = result.automation;
        kept = result.kept;
        concurrent = result.concurrent;
        restored = result.restored;
        onSaved(updated);
      } catch (error) {
        setSave({ status: 'error', message: describeError(error, 'automations') });
        return;
      }
    }
    if (bypassAction) {
      const options = newCopilotBypassOptions({
        organization: bypassOrganization,
        enterprise: bypassEnterprise,
        actorId: session.user.id,
      });
      try {
        setBypassResult(await setCopilotBypass(client, repo, bypass, options, {}));
      } catch (error) {
        setBypassResult({ failed: true, detail: describeError(error) });
      }
      // Read the lists again, so the switch shows where the agent stands now.
      setBypassRead({ status: 'loading' });
      setBypassReadKey((key) => key + 1);
    }
    setSave({ status: 'saved', automation: updated, kept, concurrent, restored });
  };

  const startFromLatest = (latest: AutomationDraft) => {
    setOriginal(latest);
    setDraft(latest);
    setSave({ status: 'idle' });
    setStep(0);
  };
  const changeContext = { triggerTitle, models: models.options };

  return (
    <>
      <PageHeader
        title="Edit automation"
        description={`“${automation.name}” in ${repo.full_name}. Only your changes are saved; anything someone else changes meanwhile stays.`}
        onBack={onExit}
        backLabel="Automations"
        backDisabled={save.status === 'saving'}
      >
        <Stepper steps={STEPS} current={step} />
      </PageHeader>

      {load.status === 'loading' ? (
        <div className={styles.planProgress} aria-busy="true" aria-label="Loading the automation">
          <Skeleton width="40%" />
          <Skeleton width="85%" />
          <Skeleton width="70%" />
        </div>
      ) : null}
      {load.status === 'error' ? (
        <Callout
          tone="danger"
          live
          title="Couldn’t open the automation"
          action={
            <>
              <Button size="sm" icon={<SyncIcon size={16} />} onClick={retry}>
                Try again
              </Button>
              <Button size="sm" variant="ghost" onClick={onExit}>
                Back to automations
              </Button>
            </>
          }
        >
          {load.message}
        </Callout>
      ) : null}

      {step === 0 && draft && validation ? (
        <>
          <AutomationForm
            mode="edit"
            draft={draft}
            onChange={setDraft}
            validation={validation}
            showErrors={showErrors}
            capabilities={capabilities}
            models={models}
          />
          <ActionBar info={changes.length > 0 ? `${plural(changes.length, 'change')}` : 'No changes yet'}>
            <Button variant="ghost" onClick={onExit}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (validation.count > 0) {
                  setShowErrors(true);
                  return;
                }
                setStep(1);
              }}
            >
              Review changes
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 1 && draft ? (
        <>
          <div className={styles.stack}>
            <Panel
              title={`Changes to “${original?.name ?? draft.name}”`}
              description={`In ${repo.full_name}. Only these changes are saved.`}
            >
              {changes.length === 0 ? (
                <Callout tone="info">
                  {bypassAction
                    ? `No automation fields changed. Saving only ${bypass ? 'adds' : 'removes'} ${COPILOT_CLOUD_AGENT} ${bypass ? 'to' : 'from'} the bypass list.`
                    : bypassAvailable
                      ? `There’s nothing to save yet. Go back to change a field, or change ${COPILOT_CLOUD_AGENT} below.`
                      : 'There’s nothing to save. Go back to make a change.'}
                </Callout>
              ) : (
                <ChangeTable rows={changes} />
              )}
              {changes.length > 0 ? (
                <Disclosure summary="API request">
                  <CodeBlock label="Update request">
                    {`PATCH /agents/repos/${repo.full_name}/automations/${automation.id}\nX-GitHub-Api-Version: 2026-03-10\n\n${JSON.stringify(payload, null, 2)}`}
                  </CodeBlock>
                </Disclosure>
              ) : null}
              {save.status === 'saved' && save.automation ? (
                <Callout tone="success" live title="Saved" icon={<CheckIcon size={16} />}>
                  “{save.automation.name}” in {repo.full_name} is updated.
                </Callout>
              ) : null}
              {save.status === 'saved' && save.kept && original ? (
                <Callout tone="info" live title="Someone else changed it after you opened it">
                  Your changes were made to the automation as it was when you saved, so their changes stayed. Theirs are below.
                  <ChangeTable className={styles.calloutTable} rows={describeChanges(original, save.kept, changeContext)} />
                </Callout>
              ) : null}
              {save.status === 'uncertain' ? (
                <Callout tone="warning" live title="Couldn’t confirm the save">
                  {save.why} Whether your changes were saved isn’t known. Check the automation on GitHub before saving again.
                </Callout>
              ) : null}
              {(save.status === 'saved' || save.status === 'uncertain') && save.restored ? (
                <Callout
                  tone={save.restored.left || save.restored.replacedAnother ? 'warning' : 'info'}
                  live
                  title="Someone else limited it at the same moment"
                >
                  {save.restored.applied.length > 0 ? (
                    <>
                      Saving had undone what they took away or narrowed, so it was made again. Nothing was widened.
                      <ChangeTable
                        className={styles.calloutTable}
                        rows={save.restored.applied.map((restriction) => describeRestriction(restriction, triggerTitle))}
                      />
                    </>
                  ) : null}
                  {save.restored.left && save.restored.left.restrictions.length > 0 ? (
                    <>
                      These couldn’t be made again: {save.restored.left.why}. Make them again on GitHub now.
                      <ChangeTable
                        className={styles.calloutTable}
                        rows={save.restored.left.restrictions.map((restriction) => describeRestriction(restriction, triggerTitle))}
                      />
                    </>
                  ) : null}
                  {save.restored.left && save.restored.left.restrictions.length === 0
                    ? `Whether that held couldn’t be confirmed: ${save.restored.left.why}. Check the automation’s history on GitHub.`
                    : null}
                  {save.restored.replacedAnother ? ' Another save landed while that was done; check the automation’s history on GitHub.' : null}
                </Callout>
              ) : null}
              {bypassResult ? (
                <Callout
                  tone={bypassResult.failed || bypassResult.needsReview ? 'warning' : 'success'}
                  live
                  title={
                    bypassResult.failed
                      ? `Some bypass lists didn’t change`
                      : bypassResult.needsReview
                        ? 'Check the bypass lists'
                        : `${COPILOT_CLOUD_AGENT} bypass`
                  }
                >
                  {bypassResult.detail}
                </Callout>
              ) : null}
              {save.status === 'stale' && original ? (
                <Callout
                  tone="warning"
                  live
                  title="This automation changed since you opened it"
                  action={
                    <Button size="sm" icon={<SyncIcon size={16} />} onClick={() => startFromLatest(save.latest)}>
                      Start from the latest version
                    </Button>
                  }
                >
                  Someone else changed settings this edit also changes, so nothing was saved. Their changes are below. Start
                  from the latest version, then make your change again.
                  <ChangeTable className={styles.calloutTable} rows={describeChanges(original, save.latest, changeContext)} />
                </Callout>
              ) : null}
              {save.status === 'saved' && save.concurrent?.status === 'replaced' ? (
                <Callout tone="warning" live title="Someone else saved a change at the same moment">
                  This save replaced their {fieldList.format(save.concurrent.fields.map((field) => FIELD_LABELS[field]))}. Their
                  version is below. Check it, and edit again if their change should stay.
                  <ChangeTable
                    className={styles.calloutTable}
                    rows={describeChanges(save.concurrent.before, save.concurrent.theirs, changeContext)}
                  />
                </Callout>
              ) : null}
              {save.status === 'saved' && save.concurrent?.status === 'unconfirmed' ? (
                <Callout tone="info" live title="Saved, not confirmed">
                  The change is saved, but {save.concurrent.why}, so whether anyone else saved at the same moment couldn’t be
                  confirmed. Check the automation’s history on GitHub.
                </Callout>
              ) : null}
              {save.status === 'error' ? (
                <Callout tone="danger" live title="Couldn’t save">
                  {save.message}
                </Callout>
              ) : null}
            </Panel>

            {bypassRead.status !== 'ready' || rulesets.length > 0 || protectionStatus === 'yes' ? (
              <CopilotBypassPanel
                scope="edit"
                label={`${COPILOT_CLOUD_AGENT} on the bypass list`}
                available={bypassAvailable}
                disabled={save.status === 'saving' || save.status === 'saved'}
                bypass={bypass}
                onBypassChange={setBypass}
                showScopes={bypass || bypassBaseline}
                status={bypassRead.status === 'ready' ? bypassStatus(rulesets) : undefined}
                organization={bypassOrganization}
                onOrganizationChange={setBypassOrganization}
                enterprise={bypassEnterprise}
                onEnterpriseChange={setBypassEnterprise}
                description={
                  bypassRead.status === 'loading'
                    ? `Checking the rulesets in ${repo.full_name}…`
                    : bypassRead.status === 'error'
                      ? `Couldn’t read the rulesets in ${repo.full_name}. ${bypassRead.message}`
                      : rulesets.length === 0
                        ? `${repo.full_name} has branch protection but no rulesets, so its protection comes from classic branch protection rules.`
                        : `${repo.full_name} has ${plural(ownRulesets.length, 'branch ruleset')}${rulesets.length > ownRulesets.length ? `, and ${plural(rulesets.length - ownRulesets.length, 'organization or enterprise ruleset')} also ${rulesets.length - ownRulesets.length === 1 ? 'applies' : 'apply'}` : ''}.`
                }
              />
            ) : null}
          </div>
          <ActionBar>
            {save.status === 'saved' ? (
              <Button variant="primary" onClick={onExit}>
                Back to automations
              </Button>
            ) : (
              <>
                <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} disabled={save.status === 'saving'} onClick={() => setStep(0)}>
                  Back
                </Button>
                <Button variant="primary" disabled={!canSave} loading={save.status === 'saving'} onClick={() => void saveChanges()}>
                  {changes.length > 0 ? 'Save changes' : bypass ? 'Add to the bypass list' : 'Remove from the bypass list'}
                </Button>
              </>
            )}
          </ActionBar>
        </>
      ) : null}
    </>
  );
}
