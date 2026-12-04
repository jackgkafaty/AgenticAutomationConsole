import { ArrowLeftIcon, ArrowRightIcon, OrganizationIcon, PersonIcon, SyncIcon, TrashIcon } from '@primer/octicons-react';
import { useEffect, useState } from 'react';
import type { AutomationType, Repository } from '../../api/types';
import { RepoPicker } from '../../components/repos/RepoPicker';
import { LedgerTable } from '../../components/run/LedgerTable';
import { RepoCheckStatus } from '../../components/run/RepoCheckStatus';
import { RunProgress } from '../../components/run/RunProgress';
import { Button } from '../../components/ui/Button';
import { Badge, Callout } from '../../components/ui/Feedback';
import { ChoiceCards, Field, TextInput } from '../../components/ui/Form';
import { ActionBar, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import { downloadText, plural, toCsv } from '../../lib/format';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import { useJobRunner } from '../../state/useJobRunner';
import { useRepoCheck } from '../../state/useRepoCheck';
import styles from '../pages.module.scss';
import {
  type DeletePlanAction,
  type DeletePlanRow,
  deleteAutomationTask,
  planDelete,
  quickFindForDelete,
} from './plan';

const STEPS = ['Automation', 'Repositories', 'Review', 'Delete'];
const PLAN_LABELS: Record<DeletePlanAction, string> = {
  delete: 'Will delete',
  none: 'No match',
  ambiguous: 'Multiple matches',
  blocked: 'Blocked',
};
const PLAN_TONES = { delete: 'danger', none: 'neutral', ambiguous: 'warning', blocked: 'warning' } as const;

export function DeleteFlow({ onExit }: { onExit: () => void }) {
  const { session, repos, setBusy } = useSession();
  const { client } = session;
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [type, setType] = useState<AutomationType>('shared');
  const [nameError, setNameError] = useState<string>();
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [confirmation, setConfirmation] = useState('');
  const check = useRepoCheck<DeletePlanRow>();
  const runner = useJobRunner();
  const target = { name: name.trim(), type };

  useEffect(() => {
    setBusy(runner.isActive);
  }, [runner.isActive, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  const targets = () => repos.repos.filter((repo) => selected.has(repo.id));
  const checkOne = (repo: Repository, call: Parameters<typeof planDelete>[3]) => planDelete(client, repo, target, call);

  const startQuickSearch = () => {
    const repositories = targets();
    setConfirmation('');
    void check.runQuick((signal) => quickFindForDelete(client, repositories, target, { signal }), {
      targets: repositories,
      check: checkOne,
    });
  };

  const startFullSearch = () => {
    setConfirmation('');
    void check.runFull(targets(), checkOne, check.state.status === 'ready' ? check.rows : null);
  };

  const goTo = (next: number) => {
    check.reset();
    setStep(next);
  };

  const continueFromCriteria = () => {
    if (!target.name) {
      setNameError('Enter the exact automation name.');
      return;
    }
    setNameError(undefined);
    setStep(1);
  };

  const rows = check.rows;
  const ready = check.state.status === 'ready';
  const deletions = rows.filter((row) => row.action === 'delete' && row.automation);
  const confirmed = confirmation.trim().toLowerCase() === session.org.login.toLowerCase();

  const runDeletion = () => {
    if (!ready || deletions.length === 0 || !confirmed) return;
    const tasks = deletions.flatMap((row) => (row.automation ? [deleteAutomationTask(client, row.repo, row.automation, target)] : []));
    setStep(3);
    void runner.start(tasks);
  };

  const exportReport = () => {
    const report: string[][] = [['Repository', 'Result', 'Details', 'Automation ID']];
    for (const item of runner.state.items) report.push([item.label, humanize(item.status), item.detail ?? '', item.resultId ?? '']);
    for (const row of rows.filter((entry) => entry.action !== 'delete')) {
      report.push([row.repo.full_name, `Not deleted: ${PLAN_LABELS[row.action]}`, row.detail, '']);
    }
    downloadText(`delete-automation-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(report));
  };

  return (
    <>
      <PageHeader
        title="Delete automation"
        description="Remove an automation by its exact name from every repository you choose."
        onBack={onExit}
        backDisabled={runner.isActive}
      >
        <Stepper steps={STEPS} current={step} />
      </PageHeader>

      {step === 0 ? (
        <>
          <Panel
            title="Which automation?"
            description="Matching is exact and case-sensitive. Only automations of the chosen type are matched."
          >
            <Field label="Automation name" error={nameError} hint="Repositories with more than one automation of this name are skipped.">
              {(control) => (
                <TextInput
                  {...control}
                  value={name}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Weekly dependency triage"
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
            <ChoiceCards
              legend="Type"
              value={type}
              onChange={setType}
              options={[
                {
                  value: 'shared',
                  title: 'Shared',
                  icon: <OrganizationIcon size={16} />,
                  description: 'Automations that belong to the repositories.',
                },
                {
                  value: 'personal',
                  title: 'Personal',
                  icon: <PersonIcon size={16} />,
                  description: 'Your own private automations. Other people’s personal automations aren’t visible.',
                },
              ]}
            />
          </Panel>
          <ActionBar>
            <Button variant="ghost" onClick={onExit}>
              Cancel
            </Button>
            <Button variant="primary" onClick={continueFromCriteria}>
              Choose repositories
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 1 ? (
        <>
          <RepoPicker mode="multiple" selected={selected} onChange={setSelected} />
          <ActionBar info={`${plural(selected.size, 'repository', 'repositories')} selected`}>
            <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} onClick={() => goTo(0)}>
              Back
            </Button>
            <Button
              variant="primary"
              disabled={selected.size === 0}
              onClick={() => {
                setStep(2);
                startQuickSearch();
              }}
            >
              Find matches
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 2 ? (
        <>
          <div className={styles.stack}>
            <Panel
              title={
                ready
                  ? `Delete “${target.name}” from ${plural(deletions.length, 'repository', 'repositories')}`
                  : `Find “${target.name}”`
              }
              description={`Looking for ${type} automations named exactly “${target.name}”. Nothing is deleted yet.`}
            >
              <Callout tone="warning" title="Deleting can’t be undone here">
                GitHub also deletes data dedicated to each automation. It may stay recoverable for a limited time under
                GitHub’s retention policy, but this console can’t restore it.
              </Callout>
              <RepoCheckStatus
                state={check.state}
                total={selected.size}
                quickTitle="Searched your automations"
                quickNote={`Found matches among the automations you created, in one pass across every selected repository. Shared automations other people created aren’t included in this pass.`}
                fullLabel="Search every repository"
                onFullCheck={startFullSearch}
                onStop={check.stopFull}
                onRetry={startQuickSearch}
              />
              {ready && deletions.length === 0 ? (
                <Callout tone="info" live title="Nothing to delete">
                  None of the selected repositories has exactly one {type} automation with this name.
                </Callout>
              ) : null}
            </Panel>

            {rows.length > 0 ? (
              <LedgerTable
                title="Matches"
                rows={rows.map((row) => ({
                  key: row.repo.full_name,
                  repo: row.repo.full_name,
                  href: row.repo.html_url,
                  group: row.action,
                  status: <Badge tone={PLAN_TONES[row.action]}>{PLAN_LABELS[row.action]}</Badge>,
                  detail: row.detail,
                  meta: row.automation ? `Automation ID ${row.automation.id}` : undefined,
                }))}
                groups={[
                  { value: 'delete', label: 'Will delete' },
                  { value: 'ambiguous', label: 'Multiple matches' },
                  { value: 'blocked', label: 'Blocked' },
                  { value: 'none', label: 'No match' },
                ]}
              />
            ) : null}

            {ready && deletions.length > 0 ? (
              <Panel
                title="Confirm deletion"
                description={`This deletes ${plural(deletions.length, 'automation')} from ${session.org.login}.`}
              >
                <div className={styles.confirmRow}>
                  <Field label={`Type ${session.org.login} to confirm`}>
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
                    Delete {plural(deletions.length, 'automation')}
                  </Button>
                </div>
              </Panel>
            ) : null}
          </div>
          <ActionBar info={check.state.status === 'quick' || check.state.status === 'full' ? 'Checking repositories…' : null}>
            <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} onClick={() => goTo(1)}>
              Back
            </Button>
            <Button
              icon={<SyncIcon size={16} />}
              disabled={check.state.status === 'quick' || check.state.status === 'full'}
              onClick={startQuickSearch}
            >
              Check again
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 3 ? (
        <RunProgress
          runner={runner}
          noun="automation"
          activeVerb="Deleting"
          doneVerb="deleted"
          onExport={exportReport}
          footer={
            <Button variant="primary" onClick={onExit}>
              Back to actions
            </Button>
          }
        />
      ) : null}
    </>
  );
}
