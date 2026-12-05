import { ArrowLeftIcon, ArrowRightIcon, TrashIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useState } from 'react';
import { RunProgress } from '../../components/run/RunProgress';
import { Button } from '../../components/ui/Button';
import { Badge, Callout } from '../../components/ui/Feedback';
import { Field, TextInput } from '../../components/ui/Form';
import { ActionBar, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import { downloadText, plural, toCsv } from '../../lib/format';
import { INITIAL_INVENTORY_VIEW, type InventoryView } from '../../lib/inventory';
import { CLOUD_AGENT_MODELS, findModel } from '../../lib/models';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import { useAutomationInventory } from '../../state/useAutomationInventory';
import { useJobRunner } from '../../state/useJobRunner';
import { AutomationInventoryPanel } from '../AutomationInventory';
import styles from '../pages.module.scss';
import { ALREADY_DELETED, deleteAutomationTask, groupForReview } from './plan';

const STEPS = ['Automations', 'Review', 'Delete'];
/** Repositories named for each automation on the review step; the rest are counted. */
const REPOSITORIES_NAMED = 6;

// Names come from the published model list, so the list costs no extra request.
const modelName = (id?: string | null) => (id ? (findModel(CLOUD_AGENT_MODELS, id)?.name ?? id) : 'Auto model');

export function DeleteFlow({ onExit }: { onExit: () => void }) {
  const { session, setBusy } = useSession();
  const { client } = session;
  const org = session.org.login;
  const inventory = useAutomationInventory();
  const runner = useJobRunner();
  const [step, setStep] = useState(0);
  const [view, setView] = useState<InventoryView>(INITIAL_INVENTORY_VIEW);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  // Automations deleted here leave the list without asking GitHub for all of it again.
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmation, setConfirmation] = useState('');

  useEffect(() => {
    setBusy(runner.isActive);
  }, [runner.isActive, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  const items = useMemo(
    () => (deleted.size === 0 ? inventory.items : inventory.items.filter((item) => !deleted.has(item.automation.id))),
    [inventory.items, deleted],
  );
  const chosen = useMemo(() => items.filter((item) => !item.blocked && selected.has(item.automation.id)), [items, selected]);
  const groups = useMemo(() => groupForReview(chosen), [chosen]);
  const repositoryCount = new Set(chosen.map((item) => item.repo.full_name.toLowerCase())).size;
  const scope = `${plural(chosen.length, 'automation')} in ${plural(repositoryCount, 'repository', 'repositories')}`;
  const confirmed = confirmation.trim().toLowerCase() === org.toLowerCase();

  const review = () => {
    setConfirmation('');
    setStep(1);
  };

  const runDeletion = () => {
    if (chosen.length === 0 || !confirmed) return;
    setStep(2);
    void runner.start(chosen.map((item) => deleteAutomationTask(client, item.repo, item.automation)));
  };

  const deleteMore = () => {
    const gone = runner.state.items.filter((item) => item.status === 'succeeded' || item.detail === ALREADY_DELETED);
    setDeleted((previous) => new Set([...previous, ...gone.map((item) => item.key)]));
    setSelected(new Set());
    setConfirmation('');
    runner.reset();
    setStep(0);
  };

  const exportReport = () => {
    const report: string[][] = [['Automation', 'Repository', 'Result', 'Details', 'Automation ID']];
    for (const item of runner.state.items) {
      report.push([item.subject ?? '', item.label, humanize(item.status), item.detail ?? '', item.key]);
    }
    downloadText(`delete-automations-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(report));
  };

  return (
    <>
      <PageHeader
        title="Delete automation"
        description="Select the automations to delete, review them, then confirm. Each one is checked again right before it’s deleted."
        onBack={onExit}
        backDisabled={runner.isActive}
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
            mode="multiple"
            selected={selected}
            onSelectedChange={setSelected}
            blockedLabel="Can’t be deleted"
            modelName={modelName}
            emptyIcon={<TrashIcon size={24} />}
          />
          <ActionBar info={chosen.length > 0 ? scope : null}>
            <Button variant="ghost" onClick={onExit}>
              Cancel
            </Button>
            <Button variant="primary" disabled={chosen.length === 0} onClick={review}>
              Review deletion
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 1 ? (
        <>
          <div className={styles.stack}>
            <Panel
              title={`Delete ${plural(chosen.length, 'automation')}`}
              description={`${scope} of ${org}. Each one is checked again right before it’s deleted, and left alone if it changed after you selected it.`}
            >
              <ul className={styles.listOptions} aria-label="Automations to delete">
                {groups.map((group) => {
                  const where =
                    group.count === group.repositories.length
                      ? `In ${plural(group.count, 'repository', 'repositories')}`
                      : `${plural(group.count, 'automation')} in ${plural(group.repositories.length, 'repository', 'repositories')}`;
                  const unnamed = group.repositories.length - REPOSITORIES_NAMED;
                  return (
                    <li key={group.key} className={styles.listEntry}>
                      <span className={styles.listOptionTitle}>
                        {group.name}
                        <Badge>{group.type === 'shared' ? 'Shared' : 'Personal'}</Badge>
                      </span>
                      <span className={styles.listOptionMeta}>
                        {where}: {group.repositories.slice(0, REPOSITORIES_NAMED).join(', ')}
                        {unnamed > 0 ? ` and ${unnamed.toLocaleString()} more` : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <Callout tone="warning" title="Deleting can’t be undone here">
                GitHub also deletes data dedicated to each automation. It may stay recoverable for a limited time under
                GitHub’s retention policy, but this console can’t restore it.
              </Callout>
              <div className={styles.confirmRow}>
                <Field label={`Type ${org} to confirm`}>
                  {(control) => (
                    <TextInput
                      {...control}
                      value={confirmation}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => setConfirmation(event.target.value)}
                    />
                  )}
                </Field>
                <Button variant="dangerSolid" icon={<TrashIcon size={16} />} disabled={!confirmed} onClick={runDeletion}>
                  Delete {plural(chosen.length, 'automation')}
                </Button>
              </div>
            </Panel>
          </div>
          <ActionBar info={scope}>
            <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} onClick={() => setStep(0)}>
              Back
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 2 ? (
        <RunProgress
          runner={runner}
          noun="automation"
          activeVerb="Deleting"
          doneVerb="deleted"
          onExport={exportReport}
          footer={
            <>
              <Button onClick={deleteMore}>Delete more automations</Button>
              <Button variant="primary" onClick={onExit}>
                Back to actions
              </Button>
            </>
          }
        />
      ) : null}
    </>
  );
}
