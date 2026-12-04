import { ArrowLeftIcon, ArrowRightIcon, OrganizationIcon, PersonIcon, SyncIcon, TrashIcon } from '@primer/octicons-react';
import { useEffect, useRef, useState } from 'react';
import { isAbortError } from '../../api/client';
import { describeError } from '../../api/errors';
import type { AutomationType } from '../../api/types';
import { RepoPicker } from '../../components/repos/RepoPicker';
import { LedgerTable } from '../../components/run/LedgerTable';
import { RunProgress } from '../../components/run/RunProgress';
import { Button } from '../../components/ui/Button';
import { Badge, Callout, ProgressBar } from '../../components/ui/Feedback';
import { ChoiceCards, Field, TextInput } from '../../components/ui/Form';
import { ActionBar, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import { downloadText, plural, toCsv } from '../../lib/format';
import { scanWithConcurrency } from '../../lib/scan';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import { useJobRunner } from '../../state/useJobRunner';
import styles from '../pages.module.scss';
import { type DeletePlanAction, type DeletePlanRow, deleteAutomationTask, planDelete } from './plan';

const STEPS = ['Automation', 'Repositories', 'Review', 'Delete'];
const PLAN_LABELS: Record<DeletePlanAction, string> = {
  delete: 'Will delete',
  none: 'No match',
  ambiguous: 'Multiple matches',
  blocked: 'Blocked',
};
const PLAN_TONES = { delete: 'danger', none: 'neutral', ambiguous: 'warning', blocked: 'warning' } as const;

type ScanState =
  | { status: 'idle' }
  | { status: 'running'; rows: DeletePlanRow[]; completed: number; total: number; waiting: boolean }
  | { status: 'ready'; rows: DeletePlanRow[] }
  | { status: 'error'; message: string };

export function DeleteFlow({ onExit }: { onExit: () => void }) {
  const { session, repos, setBusy } = useSession();
  const { client } = session;
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [type, setType] = useState<AutomationType>('shared');
  const [nameError, setNameError] = useState<string>();
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [scan, setScan] = useState<ScanState>({ status: 'idle' });
  const [confirmation, setConfirmation] = useState('');
  const scanController = useRef<AbortController | null>(null);
  const runner = useJobRunner();
  const target = { name: name.trim(), type };

  useEffect(() => {
    setBusy(runner.isActive);
  }, [runner.isActive, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);
  useEffect(() => () => scanController.current?.abort(), []);

  const startScan = async () => {
    scanController.current?.abort();
    const controller = new AbortController();
    scanController.current = controller;
    const targets = repos.repos.filter((repo) => selected.has(repo.id));
    const rows: DeletePlanRow[] = [];
    setConfirmation('');
    setScan({ status: 'running', rows: [], completed: 0, total: targets.length, waiting: false });
    try {
      await scanWithConcurrency(
        targets,
        (repo) =>
          planDelete(client, repo, target, {
            signal: controller.signal,
            onWait: (until) =>
              setScan((previous) => (previous.status === 'running' ? { ...previous, waiting: until !== null } : previous)),
          }),
        {
          concurrency: 3,
          signal: controller.signal,
          onResult: (_repo, row, completed) => {
            rows.push(row);
            setScan((previous) => (previous.status === 'running' ? { ...previous, rows: [...rows], completed } : previous));
          },
        },
      );
      setScan({ status: 'ready', rows: [...rows].sort((a, b) => a.repo.full_name.localeCompare(b.repo.full_name)) });
    } catch (error) {
      if (!isAbortError(error)) setScan({ status: 'error', message: describeError(error) });
    }
  };

  const goTo = (next: number) => {
    scanController.current?.abort();
    setScan({ status: 'idle' });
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

  const rows = scan.status === 'running' || scan.status === 'ready' ? scan.rows : [];
  const deletions = rows.filter((row) => row.action === 'delete' && row.automation);
  const confirmed = confirmation.trim().toLowerCase() === session.org.login.toLowerCase();

  const runDeletion = () => {
    if (scan.status !== 'ready' || deletions.length === 0 || !confirmed) return;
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
                void startScan();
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
                scan.status === 'ready'
                  ? `Delete “${target.name}” from ${plural(deletions.length, 'repository', 'repositories')}`
                  : `Find “${target.name}”`
              }
              description={`Looking for ${type} automations named exactly “${target.name}”.`}
            >
              <Callout tone="warning" title="Deleting can’t be undone here">
                GitHub also deletes data dedicated to each automation. It may stay recoverable for a limited time under
                GitHub’s retention policy, but this console can’t restore it.
              </Callout>
              {scan.status === 'running' ? (
                <div className={styles.planProgress}>
                  <ProgressBar
                    label="Repository checks"
                    total={scan.total}
                    segments={[{ value: scan.completed, tone: 'accent' }]}
                    valueText={`${scan.completed} of ${scan.total} checked`}
                  />
                  <p className={styles.muted} aria-live="polite">
                    {scan.completed.toLocaleString()} of {scan.total.toLocaleString()} checked. Nothing is deleted yet.
                  </p>
                  {scan.waiting ? <Callout tone="warning">Waiting for GitHub’s rate limit before continuing.</Callout> : null}
                </div>
              ) : null}
              {scan.status === 'error' ? (
                <Callout tone="danger" live title="Couldn’t check the repositories">
                  {scan.message}
                </Callout>
              ) : null}
              {scan.status === 'ready' && deletions.length === 0 ? (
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

            {scan.status === 'ready' && deletions.length > 0 ? (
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
          <ActionBar info={scan.status === 'running' ? 'Checking repositories…' : null}>
            <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} onClick={() => goTo(1)}>
              Back
            </Button>
            <Button icon={<SyncIcon size={16} />} disabled={scan.status === 'running'} onClick={() => void startScan()}>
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
