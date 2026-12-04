import { ArrowLeftIcon, ArrowRightIcon, OrganizationIcon, PersonIcon, SearchIcon, SyncIcon, TrashIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useState } from 'react';
import { type CallOptions, listUserAutomations } from '../../api/github';
import type { Automation, AutomationType, Repository } from '../../api/types';
import formStyles from '../../components/automation/AutomationForm.module.scss';
import { RepoCheckStatus } from '../../components/run/RepoCheckStatus';
import { RunProgress } from '../../components/run/RunProgress';
import { Button } from '../../components/ui/Button';
import { Callout, EmptyState } from '../../components/ui/Feedback';
import { ChoiceCards, Field, TextInput } from '../../components/ui/Form';
import { ActionBar, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import { repoEligibility } from '../../lib/eligibility';
import { downloadText, plural, toCsv } from '../../lib/format';
import { repoKey } from '../../lib/inventory';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import { useJobRunner } from '../../state/useJobRunner';
import { useRepoCheck } from '../../state/useRepoCheck';
import styles from '../pages.module.scss';
import { MatchList } from './MatchList';
import {
  type DeletePlanAction,
  type DeletePlanRow,
  deleteAutomationTask,
  nameSuggestions,
  planDelete,
  quickFindMatches,
} from './plan';

const STEPS = ['Automation', 'Matches', 'Delete'];
const NOT_DELETED: Record<DeletePlanAction, string> = {
  delete: 'Not selected',
  none: 'No match',
  ambiguous: 'Multiple matches',
  blocked: 'Can’t delete',
};
const MAX_SUGGESTIONS = 8;

export function DeleteFlow({ onExit }: { onExit: () => void }) {
  const { session, repos, setBusy } = useSession();
  const { client } = session;
  const org = session.org.login;
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [type, setType] = useState<AutomationType>('shared');
  const [nameError, setNameError] = useState<string>();
  const [created, setCreated] = useState<Automation[] | null>(null);
  // Quick-search matches stay listed while every repository is checked.
  const [quickRows, setQuickRows] = useState<DeletePlanRow[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const [confirmation, setConfirmation] = useState('');
  const check = useRepoCheck<DeletePlanRow>();
  const runner = useJobRunner();
  const target = { name: name.trim(), type };

  const knownRepos = useMemo(() => new Map(repos.repos.map((repo) => [repoKey(repo.full_name), repo])), [repos.repos]);
  const eligibleRepos = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible), [repos.repos]);
  const reposLoading = repos.status === 'loading';

  useEffect(() => {
    setBusy(runner.isActive);
  }, [runner.isActive, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  // The names you created here become one-click suggestions, since matching is exact and case-sensitive.
  useEffect(() => {
    const controller = new AbortController();
    listUserAutomations(client, { signal: controller.signal }).then(
      (automations) => setCreated(automations),
      () => {
        if (!controller.signal.aborted) setCreated([]);
      },
    );
    return () => controller.abort();
  }, [client]);

  const suggestions = useMemo(() => {
    const needle = name.trim().toLowerCase();
    return nameSuggestions(created ?? [], org)
      .filter((entry) => (!needle || entry.name.toLowerCase().includes(needle)) && !(entry.name === name.trim() && entry.type === type))
      .slice(0, MAX_SUGGESTIONS);
  }, [created, org, name, type]);

  const findMatches = () => {
    setQuickRows([]);
    setExcluded(new Set());
    setConfirmation('');
    void check.runQuick((signal) => quickFindMatches(client, org, target, { signal }));
  };

  const checkEveryRepository = () => {
    const quick = check.state.status === 'ready' && check.state.mode === 'quick' ? check.rows : null;
    setQuickRows(quick ?? []);
    setConfirmation('');
    void check.runFull(eligibleRepos, (repo: Repository, call: CallOptions) => planDelete(client, repo, target, call), quick);
  };

  const continueFromCriteria = () => {
    if (!target.name) {
      setNameError('Enter the exact automation name.');
      return;
    }
    setNameError(undefined);
    setStep(1);
    findMatches();
  };

  const scanning = check.state.status === 'quick' || check.state.status === 'full';
  const ready = check.state.status === 'ready';

  const { matches, scanErrors } = useMemo(() => {
    const live = check.state.status === 'ready' || check.state.status === 'full' ? check.state.rows : [];
    const decided = new Set<string>();
    const rows: DeletePlanRow[] = [];
    const errors: DeletePlanRow[] = [];
    // A repository checked individually overrides the quick search, unless that check failed.
    for (const row of live) {
      if (row.action === 'blocked' && !row.automation) {
        errors.push(row);
        continue;
      }
      decided.add(repoKey(row.repo.full_name));
      if (row.action !== 'none') rows.push(row);
    }
    for (const row of quickRows) if (!decided.has(repoKey(row.repo.full_name))) rows.push(row);

    const resolved = rows.map((row): DeletePlanRow => {
      const known = knownRepos.get(repoKey(row.repo.full_name));
      const repo = known ?? row.repo;
      const eligibility = known ? repoEligibility(known) : undefined;
      if (row.action === 'delete' && eligibility && !eligibility.eligible) {
        return { ...row, repo, action: 'blocked', detail: `Can’t delete here: ${eligibility.reason ?? 'not eligible'}.` };
      }
      return { ...row, repo };
    });
    resolved.sort((a, b) => a.repo.full_name.localeCompare(b.repo.full_name));
    return { matches: resolved, scanErrors: errors };
  }, [check.state, quickRows, knownRepos]);

  const deletable = matches.filter((row) => row.action === 'delete' && row.automation);
  const deletions = deletable.filter((row) => row.automation && !excluded.has(row.automation.id));
  const confirmed = confirmation.trim().toLowerCase() === org.toLowerCase();

  const runDeletion = () => {
    if (!ready || deletions.length === 0 || !confirmed) return;
    const tasks = deletions.flatMap((row) => (row.automation ? [deleteAutomationTask(client, row.repo, row.automation, target)] : []));
    setStep(2);
    void runner.start(tasks);
  };

  const exportReport = () => {
    const report: string[][] = [['Repository', 'Result', 'Details', 'Automation ID']];
    for (const item of runner.state.items) report.push([item.label, humanize(item.status), item.detail ?? '', item.resultId ?? '']);
    for (const row of matches) {
      if (row.automation && deletions.includes(row)) continue;
      report.push([
        row.repo.full_name,
        `Not deleted: ${NOT_DELETED[row.action]}`,
        row.action === 'delete' ? 'Cleared before deleting.' : row.detail,
        row.automation?.id ?? '',
      ]);
    }
    downloadText(`delete-automation-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(report));
  };

  // Personal automations are only ever visible to their creator, so the quick search already found every one.
  const offerFullCheck = type === 'shared' || check.state.status === 'error';

  return (
    <>
      <PageHeader
        title="Delete automation"
        description="Enter an automation’s exact name and type, see every repository where GitHub has it, and delete it from the ones you keep selected."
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
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') continueFromCriteria();
                  }}
                />
              )}
            </Field>
            {suggestions.length > 0 ? (
              <div className={styles.suggestionBlock}>
                <span className={styles.suggestionLabel}>Automations you created in {org}</span>
                <div className={formStyles.suggestions}>
                  {suggestions.map((entry) => (
                    <button
                      key={`${entry.type}:${entry.name}`}
                      type="button"
                      className={formStyles.suggestion}
                      onClick={() => {
                        setName(entry.name);
                        setType(entry.type);
                        setNameError(undefined);
                      }}
                    >
                      {entry.name}
                      <span className={styles.suggestionMeta}>
                        {humanize(entry.type)} · {plural(entry.repositories, 'repository', 'repositories')}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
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
              Find matches
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 1 ? (
        <>
          <div className={styles.stack}>
            <Panel
              title={
                ready
                  ? `“${target.name}” is in ${plural(matches.length, 'repository', 'repositories')}`
                  : `Finding “${target.name}”`
              }
              description={`${type === 'shared' ? 'Shared' : 'Personal'} automations named exactly “${target.name}”, as GitHub returns them. Nothing is deleted until you confirm.`}
            >
              <RepoCheckStatus
                state={check.state}
                total={eligibleRepos.length}
                quickTitle={type === 'shared' ? 'Searched the automations you created' : 'Searched your personal automations'}
                quickNote={
                  type === 'shared'
                    ? 'GitHub lists your own automations in one request. Shared automations with this name that other people created only show up when each repository is checked.'
                    : 'Other people’s personal automations are never visible, so this search is complete.'
                }
                quickLoading={`Asking GitHub where “${target.name}” exists…`}
                fullLabel={offerFullCheck ? (reposLoading ? 'Loading repositories…' : 'Check every repository') : undefined}
                fullDisabled={reposLoading}
                errorTitle="Couldn’t search your automations"
                offerFullCheckOnError
                onFullCheck={offerFullCheck ? checkEveryRepository : undefined}
                onStop={check.stopFull}
                onRetry={findMatches}
              />
              {scanErrors.length > 0 ? (
                <Callout tone="warning" title={`Couldn’t check ${plural(scanErrors.length, 'repository', 'repositories')}`}>
                  Matches there may be missing. For example, {scanErrors[0]?.repo.full_name}: {scanErrors[0]?.detail}
                </Callout>
              ) : null}
              {ready && matches.length === 0 ? (
                <EmptyState icon={<SearchIcon size={24} />} title={`No ${type} automation named “${target.name}”`}>
                  {check.state.status === 'ready' && check.state.mode === 'full'
                    ? 'No repository returned one. Names are case-sensitive.'
                    : type === 'shared'
                      ? 'None of the automations you created has this name. Names are case-sensitive. Check every repository to include shared automations other people created.'
                      : 'None of your personal automations has this name. Names are case-sensitive.'}
                </EmptyState>
              ) : null}
              {matches.length > 0 ? <MatchList rows={matches} excluded={excluded} onExcludedChange={setExcluded} /> : null}
              {ready && matches.length > 0 && deletions.length === 0 ? (
                <Callout tone="info" live>
                  {deletable.length === 0
                    ? 'None of these can be deleted here. Each repository needs attention first.'
                    : 'Select at least one repository to delete from.'}
                </Callout>
              ) : null}
            </Panel>

            {ready && deletions.length > 0 ? (
              <Panel
                title="Confirm deletion"
                description={`This deletes “${target.name}” from ${plural(deletions.length, 'repository', 'repositories')} in ${org}.`}
              >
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
                    Delete from {plural(deletions.length, 'repository', 'repositories')}
                  </Button>
                </div>
              </Panel>
            ) : null}
          </div>
          <ActionBar info={scanning ? 'Searching…' : ready ? `${plural(deletions.length, 'repository', 'repositories')} selected` : null}>
            <Button
              variant="ghost"
              icon={<ArrowLeftIcon size={16} />}
              onClick={() => {
                check.reset();
                setStep(0);
              }}
            >
              Back
            </Button>
            <Button icon={<SyncIcon size={16} />} disabled={scanning} onClick={findMatches}>
              Search again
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
            <Button variant="primary" onClick={onExit}>
              Back to actions
            </Button>
          }
        />
      ) : null}
    </>
  );
}
