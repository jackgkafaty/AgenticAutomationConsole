import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, SyncIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useState } from 'react';
import { describeError } from '../../api/errors';
import { getAutomation, updateAutomation } from '../../api/github';
import type { Automation } from '../../api/types';
import { AutomationForm } from '../../components/automation/AutomationForm';
import { CopilotBypassPanel } from '../../components/automation/CopilotBypassPanel';
import { useModelCatalog, useRepoCapabilities } from '../../components/automation/hooks';
import { Button } from '../../components/ui/Button';
import { Callout, Skeleton } from '../../components/ui/Feedback';
import { ActionBar, CodeBlock, Disclosure, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import {
  type AutomationDraft,
  buildUpdatePayload,
  describeChanges,
  draftFromAutomation,
  validateDraft,
} from '../../lib/draft';
import { allowCopilotToBypass, type CopilotBypassResult, newCopilotBypassOptions } from '../../lib/copilotBypass';
import { plural } from '../../lib/format';
import type { ListedAutomation } from '../../lib/inventory';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import styles from '../pages.module.scss';

const STEPS = ['Edit', 'Review'];

type LoadState = { status: 'loading' } | { status: 'ready' } | { status: 'error'; message: string };

type SaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  /** `automation` is null when only the Copilot bypass was applied. */
  | { status: 'saved'; automation: Automation | null }
  | { status: 'error'; message: string };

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
  const [bypass, setBypass] = useState(false);
  const [bypassOrganization, setBypassOrganization] = useState(false);
  const [bypassEnterprise, setBypassEnterprise] = useState(false);
  const [bypassResult, setBypassResult] = useState<CopilotBypassResult | null>(null);

  const { ensure: ensureProtection } = protection;
  useEffect(() => {
    const cancel = ensureProtection([repo]);
    return cancel;
  }, [ensureProtection, repo]);
  const protectionStatus = protection.statuses.get(repo.id);
  const bypassAvailable = protectionStatus === 'yes' || protectionStatus === 'unknown';
  const bypassOn = bypass && bypassAvailable;

  const capabilities = useRepoCapabilities(client, repo.full_name);
  const models = useModelCatalog(client, org);
  const validation = useMemo(
    () =>
      draft
        ? validateDraft(draft, { triggerDefinitions: capabilities.triggers, models: models.options, requireKnownTriggers: false })
        : null,
    [draft, capabilities.triggers, models.options],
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

  const canSave = changes.length > 0 || bypassOn;

  /** Saves the changed fields first, then lets Copilot bypass the repository's rulesets if asked to. */
  const saveChanges = async () => {
    if (!canSave) return;
    setSave({ status: 'saving' });
    setBypassResult(null);
    let updated: Automation | null = null;
    if (changes.length > 0) {
      try {
        updated = await updateAutomation(client, repo.owner.login, repo.name, automation.id, payload);
        onSaved(updated);
      } catch (error) {
        setSave({ status: 'error', message: describeError(error, 'automations') });
        return;
      }
    }
    if (bypassOn) {
      try {
        setBypassResult(await allowCopilotToBypass(client, repo, newCopilotBypassOptions({ organization: bypassOrganization, enterprise: bypassEnterprise }), {}));
      } catch (error) {
        setBypassResult({ failed: true, detail: describeError(error) });
      }
    }
    setSave({ status: 'saved', automation: updated });
  };

  return (
    <>
      <PageHeader
        title="Edit automation"
        description={`“${automation.name}” in ${repo.full_name}. Only the fields you change are sent.`}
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
              description={`In ${repo.full_name}. Only these fields are sent.`}
            >
              {changes.length === 0 ? (
                <Callout tone="info">
                  {bypassOn
                    ? 'No automation fields changed. Saving only adds Copilot cloud agent to the bypass list.'
                    : 'There’s nothing to save. Go back to make a change.'}
                </Callout>
              ) : (
                <div className={styles.tableBox}>
                  <table className={styles.changeTable}>
                    <thead>
                      <tr>
                        <th scope="col">Field</th>
                        <th scope="col">Before</th>
                        <th scope="col">After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {changes.map((change) => (
                        <tr key={change.field}>
                          <td>{change.field}</td>
                          <td>{change.before}</td>
                          <td>{change.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
              {bypassResult ? (
                <Callout
                  tone={bypassResult.failed ? 'warning' : 'success'}
                  live
                  title={bypassResult.failed ? 'Copilot couldn’t be added to every bypass list' : 'Copilot bypass'}
                >
                  {bypassResult.detail}
                </Callout>
              ) : null}
              {save.status === 'error' ? (
                <Callout tone="danger" live title="Couldn’t save">
                  {save.message}
                </Callout>
              ) : null}
            </Panel>

            {bypassAvailable || protectionStatus === 'checking' || protectionStatus === undefined ? (
              <CopilotBypassPanel
                scope="edit"
                available={bypassAvailable}
                disabled={save.status === 'saving' || save.status === 'saved'}
                bypass={bypass}
                onBypassChange={setBypass}
                organization={bypassOrganization}
                onOrganizationChange={setBypassOrganization}
                enterprise={bypassEnterprise}
                onEnterpriseChange={setBypassEnterprise}
                description={
                  protectionStatus === 'yes'
                    ? `${repo.full_name} has branch protection.`
                    : protectionStatus === 'unknown'
                      ? `Branch protection in ${repo.full_name} couldn’t be checked, so it may have some.`
                      : `Checking branch protection in ${repo.full_name}…`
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
                  {changes.length > 0 ? 'Save changes' : 'Add to the bypass list'}
                </Button>
              </>
            )}
          </ActionBar>
        </>
      ) : null}
    </>
  );
}
