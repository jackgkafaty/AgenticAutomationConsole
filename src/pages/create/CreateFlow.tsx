import { AlertFillIcon, ArrowLeftIcon, ArrowRightIcon, RocketIcon, SyncIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Repository } from '../../api/types';
import { AutomationForm } from '../../components/automation/AutomationForm';
import { AutomationSummary } from '../../components/automation/AutomationSummary';
import { CopilotBypassPanel } from '../../components/automation/CopilotBypassPanel';
import { useRepoCapabilities } from '../../components/automation/hooks';
import MarkdownPreview from '../../components/automation/MarkdownPreview';
import { RepoPicker } from '../../components/repos/RepoPicker';
import { LedgerTable } from '../../components/run/LedgerTable';
import { RepoCheckStatus } from '../../components/run/RepoCheckStatus';
import { RunProgress } from '../../components/run/RunProgress';
import { Button } from '../../components/ui/Button';
import { Badge, Callout, Spinner } from '../../components/ui/Feedback';
import { ActionBar, CodeBlock, Disclosure, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import { newCopilotBypassOptions } from '../../lib/copilotBypass';
import { buildCreatePayload, createEmptyDraft, validateDraft } from '../../lib/draft';
import { repoEligibility } from '../../lib/eligibility';
import { downloadText, plural, toCsv } from '../../lib/format';
import type { InventoryItem } from '../../lib/inventory';
import { humanize } from '../../lib/triggers';
import { useModelCatalog } from '../../state/modelCatalog';
import { useSession } from '../../state/session';
import { useJobRunner } from '../../state/useJobRunner';
import { useRepoCheck } from '../../state/useRepoCheck';
import styles from '../pages.module.scss';
import {
  checkRepositoryForCreate,
  type CreatePlanAction,
  type CreatePlanRow,
  copilotBypassTask,
  createAutomationTask,
  quickPlanCreate,
} from './plan';

const STEPS = ['Configure', 'Repositories', 'Review', 'Deploy'];
const PLAN_LABELS: Record<CreatePlanAction, string> = {
  create: 'Will create',
  exists: 'Already exists',
  blocked: 'Blocked',
};
const PLAN_TONES = { create: 'accent', exists: 'neutral', blocked: 'danger' } as const;

function focusFirstProblem() {
  requestAnimationFrame(() => {
    const invalid = document.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (invalid) {
      invalid.focus({ preventScroll: true });
      invalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      document.getElementById('automation-triggers')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}

/**
 * Creates one automation across selected repositories. Leaving hands back the automations of yours it created or found,
 * so the automations list adds them without loading again. `known` is that list once it has finished loading, so the
 * review's quick check needn't ask GitHub for it again.
 */
export function CreateFlow({
  onExit,
  known = null,
}: {
  onExit: (found: InventoryItem[]) => void;
  known?: readonly InventoryItem[] | null;
}) {
  const { session, repos, setBusy, protection } = useSession();
  const { client } = session;
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState(createEmptyDraft);
  const [showErrors, setShowErrors] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const check = useRepoCheck<CreatePlanRow>();
  const runner = useJobRunner();
  const models = useModelCatalog(client, session.org.login);
  const [bypass, setBypass] = useState(false);
  const [bypassOrganization, setBypassOrganization] = useState(false);
  const [bypassEnterprise, setBypassEnterprise] = useState(false);
  // Every automation of yours that deploys created or found, by ID, including runs started over with "Create another".
  // A create whose bypass step then failed still counts; one a dropped connection left unconfirmed shows up on the next
  // Refresh all.
  const found = useRef(new Map<string, InventoryItem>());
  const exit = () => onExit([...found.current.values()]);

  const eligibleRepos = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible), [repos.repos]);
  // GitHub lists triggers and tools per repository, and they match across repositories. The first eligible repository
  // supplies them. The API returns repositories alphabetically, so it stays stable while later pages load. Every target
  // is checked again before anything is created.
  const sourceFullName = eligibleRepos[0]?.full_name ?? null;
  const capabilities = useRepoCapabilities(client, sourceFullName);
  const validation = useMemo(
    () =>
      validateDraft(draft, {
        triggerDefinitions: capabilities.triggers,
        models: models.options,
        disabledModels: models.disabled,
        requireKnownTriggers: capabilities.triggers !== null,
      }),
    [draft, capabilities.triggers, models.options, models.disabled],
  );

  useEffect(() => {
    setBusy(runner.isActive);
  }, [runner.isActive, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  const targets = () => repos.repos.filter((repo) => selected.has(repo.id));
  const selectedRepos = useMemo(() => repos.repos.filter((repo) => selected.has(repo.id)), [repos.repos, selected]);

  // Review checks the selected repositories' branch protection ahead of the background check, to offer the Copilot
  // bypass. Recheck asks GitHub again for just these repositories, for rules added since signing in.
  const { ensure: ensureProtection, recheck: recheckProtection, statuses: protectionStatuses } = protection;
  const [recheckRound, setRecheckRound] = useState(0);
  useEffect(() => {
    if (step !== 2) return undefined;
    const cancel = ensureProtection(selectedRepos, { first: true });
    return cancel;
  }, [step, ensureProtection, selectedRepos]);
  useEffect(() => {
    if (step !== 2 || recheckRound === 0) return undefined;
    return recheckProtection(selectedRepos);
  }, [step, recheckRound, recheckProtection, selectedRepos]);
  const protectionCounts = useMemo(() => {
    const counts = { protected: 0, checking: 0, unknown: 0 };
    for (const repo of selectedRepos) {
      const status = protectionStatuses.get(repo.id);
      if (status === 'yes') counts.protected += 1;
      else if (status === 'unknown') counts.unknown += 1;
      else if (status !== 'no') counts.checking += 1;
    }
    return counts;
  }, [selectedRepos, protectionStatuses]);
  const bypassAvailable = protectionCounts.protected > 0 || protectionCounts.unknown > 0;
  const rechecking = recheckRound > 0 && protectionCounts.checking > 0;
  const protectionSummary = (() => {
    const { protected: shielded, checking, unknown } = protectionCounts;
    const total = selectedRepos.length;
    if (checking > 0) {
      return `Checking the selected repositories: ${(total - checking).toLocaleString()} of ${total.toLocaleString()} done${shielded > 0 ? `, ${shielded.toLocaleString()} protected so far` : ''}.`;
    }
    const failed = unknown > 0 ? ` · ${unknown.toLocaleString()} couldn’t be checked` : '';
    if (shielded > 0) return `${plural(shielded, 'selected repository has', 'selected repositories have')} branch protection${failed}.`;
    if (unknown > 0) return `${plural(unknown, 'selected repository', 'selected repositories')} couldn’t be checked for branch protection.`;
    return total === 1 ? 'The selected repository has no branch protection.' : `None of the ${total.toLocaleString()} selected repositories has branch protection.`;
  })();
  const bypassOn = bypass && bypassAvailable;
  const source = sourceFullName ?? '';
  const checkOne = (repo: Repository, call: Parameters<typeof checkRepositoryForCreate>[4]) =>
    checkRepositoryForCreate(client, repo, draft, source, call);

  const startQuickCheck = () => {
    const repositories = targets();
    void check.runQuick((signal) => quickPlanCreate(client, repositories, draft, source, { signal, known }), {
      targets: repositories,
      check: checkOne,
    });
  };

  const startFullCheck = () => {
    void check.runFull(targets(), checkOne, check.state.status === 'ready' ? check.rows : null);
  };

  const goTo = (target: number) => {
    check.reset();
    setStep(target);
  };

  const continueFromConfigure = () => {
    if (validation.count > 0) {
      setShowErrors(true);
      focusFirstProblem();
      return;
    }
    setStep(1);
  };

  const continueToReview = () => {
    setRecheckRound(0);
    setStep(2);
    startQuickCheck();
  };

  const payload = useMemo(() => buildCreatePayload(draft), [draft]);
  const planRows = check.rows;
  const creates = planRows.filter((row) => row.action === 'create');
  const skipped = planRows.length - creates.length;
  const planReady = check.state.status === 'ready';
  // Where the automation already exists, the bypass still applies to repositories with branch protection.
  const bypassOnly = bypassOn
    ? planRows.filter((row) => row.action === 'exists' && protectionStatuses.get(row.repo.id) !== 'no')
    : [];
  const deployable = creates.length + bypassOnly.length;

  const deploy = () => {
    if (!planReady || deployable === 0) return;
    const options = bypassOn
      ? newCopilotBypassOptions({ organization: bypassOrganization, enterprise: bypassEnterprise, actorId: session.user.id })
      : undefined;
    const tasks = [
      ...creates.map((row) =>
        createAutomationTask(client, row.repo, payload, draft.type, session.user.id, options, (automation) =>
          found.current.set(automation.id, { automation, repo: row.repo }),
        ),
      ),
      ...(options ? bypassOnly.map((row) => copilotBypassTask(client, row.repo, row.existingId, options)) : []),
    ];
    setStep(3);
    void runner.start(tasks);
  };

  const exportReport = () => {
    const rows: string[][] = [['Repository', 'Result', 'Details', 'Automation ID']];
    for (const item of runner.state.items) rows.push([item.label, humanize(item.status), item.detail ?? '', item.resultId ?? '']);
    const attempted = new Set(runner.state.items.map((item) => item.key));
    for (const row of planRows.filter((entry) => !attempted.has(entry.repo.full_name))) {
      rows.push([row.repo.full_name, `Not deployed: ${PLAN_LABELS[row.action]}`, row.detail, row.existingId ?? '']);
    }
    const slug = draft.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'automation';
    downloadText(`create-${slug}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
  };

  const startOver = () => {
    setBypass(false);
    setBypassOrganization(false);
    setBypassEnterprise(false);
    runner.reset();
    check.reset();
    setDraft(createEmptyDraft());
    setSelected(new Set());
    setShowErrors(false);
    setStep(0);
  };

  return (
    <>
      <PageHeader
        title="New automation"
        description="Create an automation to run on a schedule or in response to events like new issues or updated pull requests, then deploy it to the repositories you choose."
        onBack={exit}
        backLabel="Automations"
        backDisabled={runner.isActive}
      >
        <Stepper steps={STEPS} current={step} />
      </PageHeader>

      {step === 0 ? (
        <>
          <AutomationForm
            mode="create"
            draft={draft}
            onChange={setDraft}
            validation={validation}
            showErrors={showErrors}
            capabilities={capabilities}
            models={models}
          />
          <ActionBar
            info={
              showErrors && validation.count > 0 ? (
                <span className={styles.problem}>
                  <AlertFillIcon size={16} aria-hidden="true" />
                  Fix {plural(validation.count, 'issue')} to continue
                </span>
              ) : capabilities.status === 'loading' ? (
                <span className={styles.infoText}>
                  <Spinner size="sm" /> Loading triggers and tools
                </span>
              ) : null
            }
          >
            <Button variant="ghost" onClick={exit}>
              Cancel
            </Button>
            <Button variant="primary" onClick={continueFromConfigure} disabled={capabilities.status === 'loading'}>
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
            <Button variant="primary" disabled={selected.size === 0} onClick={continueToReview}>
              Continue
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
                planReady
                  ? `Create “${payload.name}” in ${plural(creates.length, 'repository', 'repositories')}`
                  : `Create “${payload.name}”`
              }
              description="Review exactly what will be created. Nothing changes until you deploy."
            >
              {draft.type === 'personal' && selected.size > 1 ? (
                <Callout tone="warning" title="Personal automations run as you">
                  Each copy is private to you, acts with your identity, and charges AI credits to you.
                </Callout>
              ) : null}
              {draft.enabled ? (
                <Callout tone="info">Each automation starts responding to its triggers as soon as it’s created.</Callout>
              ) : null}
              {draft.tools.length > 0 ? (
                <Callout tone="info">
                  If a repository doesn’t allow some of the selected tools, such as security alert tools where alerts aren’t
                  enabled, the automation is created there without them. The results list what was left out.
                </Callout>
              ) : null}
              <AutomationSummary draft={draft} models={models.options} definitions={capabilities.triggers} />
              <div>
                <Disclosure summary="Prompt">
                  <MarkdownPreview source={draft.prompt} />
                </Disclosure>
                <Disclosure summary="API request">
                  <CodeBlock label="Request sent to each repository">
                    {`POST /agents/repos/{owner}/{repo}/automations\nX-GitHub-Api-Version: 2026-03-10\n\n${JSON.stringify(payload, null, 2)}`}
                  </CodeBlock>
                </Disclosure>
              </div>
            </Panel>

            <CopilotBypassPanel
              scope="deploy"
              available={bypassAvailable}
              note={bypassAvailable}
              actions={
                <Button
                  size="sm"
                  icon={<SyncIcon size={16} />}
                  disabled={rechecking}
                  onClick={() => setRecheckRound((round) => round + 1)}
                >
                  {rechecking ? 'Rechecking…' : 'Recheck'}
                </Button>
              }
              bypass={bypass}
              onBypassChange={setBypass}
              organization={bypassOrganization}
              onOrganizationChange={setBypassOrganization}
              enterprise={bypassEnterprise}
              onEnterpriseChange={setBypassEnterprise}
              description={protectionSummary}
            />

            <RepoCheckStatus
              state={check.state}
              total={selected.size}
              quickTitle="Quick check done"
              quickNote="Your existing automations with this name were found in one pass across every selected repository. Shared automations other people created aren’t visible to this pass, but each repository is checked again right before its automation is created, so nothing is ever duplicated."
              fullLabel="Check every repository now"
              onFullCheck={startFullCheck}
              onStop={check.stopFull}
              onRetry={startQuickCheck}
            />

            {planRows.length > 0 ? (
              <LedgerTable
                title="Plan"
                rows={planRows.map((row) => ({
                  key: row.repo.full_name,
                  repo: row.repo.full_name,
                  href: row.repo.html_url,
                  group: row.action,
                  status: <Badge tone={PLAN_TONES[row.action]}>{PLAN_LABELS[row.action]}</Badge>,
                  detail: row.detail,
                  meta: row.existingId ? `Existing automation ${row.existingId}` : undefined,
                }))}
                groups={[
                  { value: 'create', label: 'Will create' },
                  { value: 'blocked', label: 'Blocked' },
                  { value: 'exists', label: 'Already exists' },
                ]}
              />
            ) : null}
          </div>
          <ActionBar
            info={
              planReady
                ? `${plural(creates.length, 'automation')} to create${skipped > 0 ? ` · ${plural(skipped, 'repository', 'repositories')} skipped` : ''}${bypassOn ? ' · Copilot added to bypass lists' : ''}`
                : check.state.status === 'quick' || check.state.status === 'full'
                  ? 'Checking repositories…'
                  : null
            }
          >
            <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} onClick={() => goTo(1)}>
              Back
            </Button>
            <Button
              icon={<SyncIcon size={16} />}
              disabled={check.state.status === 'quick' || check.state.status === 'full'}
              onClick={startQuickCheck}
            >
              Check again
            </Button>
            <Button
              variant="primary"
              icon={<RocketIcon size={16} />}
              disabled={!planReady || deployable === 0}
              onClick={deploy}
            >
              Deploy
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 3 ? (
        <RunProgress
          runner={runner}
          noun="automation"
          activeVerb="Creating"
          doneVerb="created"
          onExport={exportReport}
          footer={
            <>
              <Button onClick={startOver}>Create another</Button>
              <Button variant="primary" onClick={exit}>
                Back to automations
              </Button>
            </>
          }
        />
      ) : null}
    </>
  );
}
