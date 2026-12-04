import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, PencilIcon, SyncIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useState } from 'react';
import { isAbortError } from '../../api/client';
import { describeError } from '../../api/errors';
import { getAutomation, listRepoAutomations, updateAutomation } from '../../api/github';
import type { Automation, Repository } from '../../api/types';
import { AutomationForm } from '../../components/automation/AutomationForm';
import { useModelCatalog, useRepoCapabilities } from '../../components/automation/hooks';
import { RepoPicker } from '../../components/repos/RepoPicker';
import { Button } from '../../components/ui/Button';
import { Badge, Callout, EmptyState, Skeleton } from '../../components/ui/Feedback';
import { ActionBar, CodeBlock, Disclosure, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import {
  type AutomationDraft,
  buildUpdatePayload,
  describeChanges,
  draftFromAutomation,
  validateDraft,
} from '../../lib/draft';
import { cx, plural, relativeTime } from '../../lib/format';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import styles from '../pages.module.scss';

const STEPS = ['Repository', 'Automation', 'Edit', 'Review'];

type ListState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; automations: Automation[] }
  | { status: 'error'; message: string };

type SaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'saved'; automation: Automation }
  | { status: 'error'; message: string };

export function EditFlow({ onExit }: { onExit: () => void }) {
  const { session, repos, setBusy } = useSession();
  const { client } = session;
  const [step, setStep] = useState(0);
  const [selectedRepo, setSelectedRepo] = useState<Set<number>>(() => new Set());
  const [list, setList] = useState<ListState>({ status: 'idle' });
  const [automationId, setAutomationId] = useState<string | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string>();
  const [original, setOriginal] = useState<AutomationDraft | null>(null);
  const [draft, setDraft] = useState<AutomationDraft | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [save, setSave] = useState<SaveState>({ status: 'idle' });

  const repo: Repository | undefined = repos.repos.find((candidate) => selectedRepo.has(candidate.id));
  const capabilities = useRepoCapabilities(client, step >= 2 && repo ? repo.full_name : null);
  const models = useModelCatalog(client, session.org.login);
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

  const loadAutomations = async (target: Repository) => {
    setList({ status: 'loading' });
    setAutomationId(null);
    try {
      const automations = await listRepoAutomations(client, target.owner.login, target.name);
      setList({ status: 'ready', automations: [...automations].sort((a, b) => a.name.localeCompare(b.name)) });
    } catch (error) {
      if (!isAbortError(error)) setList({ status: 'error', message: describeError(error, 'automations') });
    }
  };

  const openAutomation = async () => {
    if (!repo || !automationId) return;
    setLoadingDetails(true);
    setDetailsError(undefined);
    try {
      const automation = await getAutomation(client, repo.owner.login, repo.name, automationId);
      const loaded = draftFromAutomation(automation);
      setOriginal(loaded);
      setDraft(loaded);
      setShowErrors(false);
      setSave({ status: 'idle' });
      setStep(2);
    } catch (error) {
      setDetailsError(describeError(error, 'automations'));
    } finally {
      setLoadingDetails(false);
    }
  };

  const triggerTitle = (id: string) => capabilities.triggers?.find((trigger) => trigger.id === id)?.title ?? humanize(id);
  const changes = original && draft ? describeChanges(original, draft, { triggerTitle, models: models.options }) : [];
  const payload = original && draft ? buildUpdatePayload(original, draft) : {};

  const saveChanges = async () => {
    if (!repo || !automationId || changes.length === 0) return;
    setSave({ status: 'saving' });
    try {
      const updated = await updateAutomation(client, repo.owner.login, repo.name, automationId, payload);
      setSave({ status: 'saved', automation: updated });
    } catch (error) {
      setSave({ status: 'error', message: describeError(error, 'automations') });
    }
  };

  const editAnother = () => {
    setSave({ status: 'idle' });
    setOriginal(null);
    setDraft(null);
    setAutomationId(null);
    if (repo) void loadAutomations(repo);
    setStep(1);
  };

  const selectedAutomation = list.status === 'ready' ? list.automations.find((automation) => automation.id === automationId) : undefined;

  return (
    <>
      <PageHeader
        title="Edit automation"
        description="Change one automation in one repository. Only the fields you change are sent."
        onBack={onExit}
        backDisabled={save.status === 'saving'}
      >
        <Stepper steps={STEPS} current={step} />
      </PageHeader>

      {step === 0 ? (
        <>
          <RepoPicker mode="single" selected={selectedRepo} onChange={setSelectedRepo} />
          <ActionBar info={repo ? repo.full_name : 'Choose a repository'}>
            <Button variant="ghost" onClick={onExit}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!repo}
              onClick={() => {
                if (!repo) return;
                setStep(1);
                void loadAutomations(repo);
              }}
            >
              Show automations
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 1 && repo ? (
        <>
          <Panel
            title={`Automations in ${repo.full_name}`}
            description="Shared automations and your personal ones are listed. Other people’s personal automations aren’t visible."
            actions={
              <Button size="sm" icon={<SyncIcon size={16} />} disabled={list.status === 'loading'} onClick={() => void loadAutomations(repo)}>
                Refresh
              </Button>
            }
          >
            {list.status === 'loading' ? (
              <div className={styles.planProgress} aria-busy="true" aria-label="Loading automations">
                <Skeleton width="50%" />
                <Skeleton width="80%" />
                <Skeleton width="65%" />
              </div>
            ) : null}
            {list.status === 'error' ? (
              <Callout tone="danger" live title="Couldn’t load automations">
                {list.message}
              </Callout>
            ) : null}
            {list.status === 'ready' && list.automations.length === 0 ? (
              <EmptyState icon={<PencilIcon size={24} />} title="No automations to edit">
                This repository has no shared automations and none of your personal ones.
              </EmptyState>
            ) : null}
            {list.status === 'ready' && list.automations.length > 0 ? (
              <ul className={styles.listOptions} aria-label="Automations">
                {list.automations.map((automation) => {
                  const triggerCount = Object.keys(automation.triggers ?? {}).length;
                  const checked = automation.id === automationId;
                  return (
                    <li key={automation.id}>
                      <label className={cx(styles.listOption, checked && styles.listOptionSelected)}>
                        <input
                          type="radio"
                          name="automation"
                          checked={checked}
                          onChange={() => setAutomationId(automation.id)}
                        />
                        <span>
                          <span className={styles.listOptionTitle}>
                            {automation.name}
                            <Badge>{automation.type === 'shared' ? 'Shared' : 'Personal'}</Badge>
                            {automation.enabled === false ? <Badge>Turned off</Badge> : <Badge tone="success">Enabled</Badge>}
                          </span>
                          <span className={styles.listOptionMeta}>
                            {triggerCount === 0 ? 'No triggers' : plural(triggerCount, 'trigger')}
                            {automation.model ? ` · ${automation.model}` : ' · Auto model'}
                            {automation.updated_at ? ` · updated ${relativeTime(automation.updated_at)}` : ''}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {detailsError ? (
              <Callout tone="danger" live title="Couldn’t open the automation">
                {detailsError}
              </Callout>
            ) : null}
          </Panel>
          <ActionBar info={selectedAutomation ? selectedAutomation.name : null}>
            <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} onClick={() => setStep(0)}>
              Back
            </Button>
            <Button variant="primary" disabled={!automationId} loading={loadingDetails} onClick={() => void openAutomation()}>
              Edit
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 2 && draft && validation ? (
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
            <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} onClick={() => setStep(1)}>
              Back
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (validation.count > 0) {
                  setShowErrors(true);
                  return;
                }
                setStep(3);
              }}
            >
              Review changes
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 3 && draft && repo ? (
        <>
          <div className={styles.stack}>
            <Panel title={`Changes to “${original?.name ?? draft.name}”`} description={`In ${repo.full_name}. Only these fields are sent.`}>
              {changes.length === 0 ? (
                <Callout tone="info">There’s nothing to save. Go back to make a change.</Callout>
              ) : (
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
              )}
              {changes.length > 0 ? (
                <Disclosure summary="API request">
                  <CodeBlock label="Update request">
                    {`PATCH /agents/repos/${repo.full_name}/automations/${automationId}\nX-GitHub-Api-Version: 2026-03-10\n\n${JSON.stringify(payload, null, 2)}`}
                  </CodeBlock>
                </Disclosure>
              ) : null}
              {save.status === 'saved' ? (
                <Callout tone="success" live title="Saved" icon={<CheckIcon size={16} />}>
                  “{save.automation.name}” in {repo.full_name} is updated.
                </Callout>
              ) : null}
              {save.status === 'error' ? (
                <Callout tone="danger" live title="Couldn’t save">
                  {save.message}
                </Callout>
              ) : null}
            </Panel>
          </div>
          <ActionBar>
            {save.status === 'saved' ? (
              <>
                <Button onClick={editAnother}>Edit another automation</Button>
                <Button variant="primary" onClick={onExit}>
                  Back to actions
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} disabled={save.status === 'saving'} onClick={() => setStep(2)}>
                  Back
                </Button>
                <Button variant="primary" disabled={changes.length === 0} loading={save.status === 'saving'} onClick={() => void saveChanges()}>
                  Save changes
                </Button>
              </>
            )}
          </ActionBar>
        </>
      ) : null}
    </>
  );
}
