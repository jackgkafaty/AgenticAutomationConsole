import { TrashIcon } from '@primer/octicons-react';
import { useEffect, useState } from 'react';
import { RunProgress } from '../../components/run/RunProgress';
import { Button } from '../../components/ui/Button';
import { Callout } from '../../components/ui/Feedback';
import { Field, TextInput } from '../../components/ui/Form';
import { ActionBar, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import { downloadText, plural, toCsv } from '../../lib/format';
import type { ListedAutomation } from '../../lib/inventory';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import { PARALLEL_TASKS, useJobRunner } from '../../state/useJobRunner';
import styles from '../pages.module.scss';
import { ReviewGroups } from '../ReviewGroups';
import { ALREADY_DELETED, deleteAutomationTask } from './plan';

const STEPS = ['Review', 'Delete'];

/** Deletes the automations selected in the list, after a grouped review and a typed confirmation. */
export function DeleteFlow({
  items,
  onExit,
}: {
  items: readonly ListedAutomation[];
  /** Receives the IDs of automations that no longer exist, so the list can drop them. */
  onExit: (gone: string[]) => void;
}) {
  const { session, setBusy } = useSession();
  const { client } = session;
  const org = session.org.login;
  const runner = useJobRunner({ minIntervalMs: 0, concurrency: PARALLEL_TASKS });
  const [step, setStep] = useState(0);
  const [confirmation, setConfirmation] = useState('');
  const repositoryCount = new Set(items.map((item) => item.repo.full_name.toLowerCase())).size;
  const scope = `${plural(items.length, 'automation')} in ${plural(repositoryCount, 'repository', 'repositories')}`;
  const confirmed = confirmation.trim().toLowerCase() === org.toLowerCase();

  useEffect(() => {
    setBusy(runner.isActive);
  }, [runner.isActive, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  const runDeletion = () => {
    if (items.length === 0 || !confirmed) return;
    setStep(1);
    void runner.start(items.map((item) => deleteAutomationTask(client, item.repo, item.automation)));
  };

  const exit = () => {
    const gone = runner.state.items.filter((item) => item.status === 'succeeded' || item.detail === ALREADY_DELETED);
    onExit(gone.map((item) => item.key));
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
        title={`Delete ${plural(items.length, 'automation')}`}
        description="Each one is checked again right before it’s deleted, and left alone if it changed after you selected it."
        onBack={exit}
        backLabel="Automations"
        backDisabled={runner.isActive}
      >
        <Stepper steps={STEPS} current={step} />
      </PageHeader>

      {step === 0 ? (
        <>
          <div className={styles.stack}>
            <Panel title="Automations to delete" description={`${scope} of ${org}.`}>
              <ReviewGroups items={items} label="Automations to delete" />
              <Callout tone="warning" title="Deleting can’t be undone here">
                GitHub also deletes data dedicated to each automation. It may stay recoverable for a limited time under
                GitHub’s retention policy, but this console can’t restore it.
              </Callout>
            </Panel>
            <Panel title="Confirm" description="Type the organization name to delete these automations.">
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
                  Delete {plural(items.length, 'automation')}
                </Button>
              </div>
            </Panel>
          </div>
          <ActionBar info={scope}>
            <Button variant="ghost" onClick={exit}>
              Cancel
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 1 ? (
        <RunProgress
          runner={runner}
          noun="automation"
          activeVerb="Deleting"
          doneVerb="deleted"
          onExport={exportReport}
          footer={
            <Button variant="primary" onClick={exit}>
              Back to automations
            </Button>
          }
        />
      ) : null}
    </>
  );
}
