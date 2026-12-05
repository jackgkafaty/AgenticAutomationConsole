import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, PencilIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useState } from 'react';
import { describeError } from '../../api/errors';
import { getAutomation, updateAutomation } from '../../api/github';
import type { Automation } from '../../api/types';
import { AutomationForm } from '../../components/automation/AutomationForm';
import { useModelCatalog, useRepoCapabilities } from '../../components/automation/hooks';
import { Button } from '../../components/ui/Button';
import { Callout } from '../../components/ui/Feedback';
import { ActionBar, CodeBlock, Disclosure, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import {
  type AutomationDraft,
  buildUpdatePayload,
  describeChanges,
  draftFromAutomation,
  validateDraft,
} from '../../lib/draft';
import { plural } from '../../lib/format';
import { INITIAL_INVENTORY_VIEW, type InventoryView, type ListedAutomation } from '../../lib/inventory';
import { findModel } from '../../lib/models';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import { useAutomationInventory } from '../../state/useAutomationInventory';
import { AutomationInventoryPanel } from '../AutomationInventory';
import styles from '../pages.module.scss';

const STEPS = ['Automation', 'Edit', 'Review'];

type SaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'saved'; automation: Automation }
  | { status: 'error'; message: string };

export function EditFlow({ onExit }: { onExit: () => void }) {
  const { session, setBusy } = useSession();
  const { client } = session;
  const org = session.org.login;
  const [step, setStep] = useState(0);
  const inventory = useAutomationInventory();
  const [view, setView] = useState<InventoryView>(INITIAL_INVENTORY_VIEW);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [updates, setUpdates] = useState<ReadonlyMap<string, Automation>>(() => new Map());
  const [editing, setEditing] = useState<ListedAutomation | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string>();
  const [original, setOriginal] = useState<AutomationDraft | null>(null);
  const [draft, setDraft] = useState<AutomationDraft | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [save, setSave] = useState<SaveState>({ status: 'idle' });

  const repo = editing?.repo;
  const capabilities = useRepoCapabilities(client, step >= 1 && repo ? repo.full_name : null);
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

  // Saved edits show in the list right away, without asking GitHub for the whole list again.
  const items = useMemo<ListedAutomation[]>(
    () =>
      inventory.items.map((item) => {
        const update = updates.get(item.automation.id);
        return update ? { ...item, automation: { ...item.automation, ...update } } : item;
      }),
    [inventory.items, updates],
  );
  const choice = items.find((item) => selected.has(item.automation.id));
  const modelName = (id?: string | null) => (id ? (findModel(models.options, id)?.name ?? id) : 'Auto model');

  const openAutomation = async () => {
    if (!choice || choice.blocked) return;
    setLoadingDetails(true);
    setDetailsError(undefined);
    try {
      const automation = await getAutomation(client, choice.repo.owner.login, choice.repo.name, choice.automation.id);
      const loaded = draftFromAutomation(automation);
      setEditing(choice);
      setOriginal(loaded);
      setDraft(loaded);
      setShowErrors(false);
      setSave({ status: 'idle' });
      setStep(1);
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
    if (!editing || changes.length === 0) return;
    const { automation, repo: target } = editing;
    setSave({ status: 'saving' });
    try {
      const updated = await updateAutomation(client, target.owner.login, target.name, automation.id, payload);
      setUpdates((previous) => new Map(previous).set(automation.id, updated));
      setSave({ status: 'saved', automation: updated });
    } catch (error) {
      setSave({ status: 'error', message: describeError(error, 'automations') });
    }
  };

  const editAnother = () => {
    setSave({ status: 'idle' });
    setOriginal(null);
    setDraft(null);
    setEditing(null);
    setStep(0);
  };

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
          <AutomationInventoryPanel
            inventory={inventory}
            items={items}
            view={view}
            onViewChange={setView}
            mode="single"
            selected={selected}
            onSelectedChange={setSelected}
            blockedLabel="Can’t be edited"
            modelName={modelName}
            emptyIcon={<PencilIcon size={24} />}
          >
            {detailsError ? (
              <Callout tone="danger" live title="Couldn’t open the automation">
                {detailsError}
              </Callout>
            ) : null}
          </AutomationInventoryPanel>
          <ActionBar info={choice ? `${choice.automation.name} · ${choice.repo.full_name}` : null}>
            <Button variant="ghost" onClick={onExit}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!choice || Boolean(choice.blocked)}
              loading={loadingDetails}
              onClick={() => void openAutomation()}
            >
              Edit
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 1 && draft && validation ? (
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
            <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} onClick={() => setStep(0)}>
              Back
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (validation.count > 0) {
                  setShowErrors(true);
                  return;
                }
                setStep(2);
              }}
            >
              Review changes
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 2 && draft && editing ? (
        <>
          <div className={styles.stack}>
            <Panel
              title={`Changes to “${original?.name ?? draft.name}”`}
              description={`In ${editing.repo.full_name}. Only these fields are sent.`}
            >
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
                    {`PATCH /agents/repos/${editing.repo.full_name}/automations/${editing.automation.id}\nX-GitHub-Api-Version: 2026-03-10\n\n${JSON.stringify(payload, null, 2)}`}
                  </CodeBlock>
                </Disclosure>
              ) : null}
              {save.status === 'saved' ? (
                <Callout tone="success" live title="Saved" icon={<CheckIcon size={16} />}>
                  “{save.automation.name}” in {editing.repo.full_name} is updated.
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
                <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} disabled={save.status === 'saving'} onClick={() => setStep(1)}>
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
