import {
  AlertIcon,
  ArrowDownIcon,
  BrowserIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleSlashIcon,
  ClockIcon,
  CommentDiscussionIcon,
  CopilotIcon,
  FileIcon,
  GearIcon,
  GitBranchIcon,
  type Icon,
  InfoIcon,
  LightBulbIcon,
  LinkExternalIcon,
  MarkGithubIcon,
  NoteIcon,
  PencilIcon,
  RepoPushIcon,
  ReportIcon,
  SearchIcon,
  StopwatchIcon,
  SyncIcon,
  TerminalIcon,
  ToolsIcon,
  XCircleIcon,
  XIcon,
} from '@primer/octicons-react';
import { memo, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import MarkdownPreview from '../../components/automation/MarkdownPreview';
import { Button, ButtonLink } from '../../components/ui/Button';
import { CopilotAnimation } from '../../components/ui/CopilotAnimation';
import { Dropdown, type DropdownOption } from '../../components/ui/Dropdown';
import { Callout, EmptyState, Skeleton, Spinner } from '../../components/ui/Feedback';
import { PageHeader } from '../../components/ui/Layout';
import { WorkingDots } from '../../components/ui/WorkingDots';
import { cx, formatDuration, relativeTime } from '../../lib/format';
import type { ListedAutomation } from '../../lib/inventory';
import { OUTPUT_LIMIT, type RunStep, type StepIcon } from '../../lib/runLog';
import { isRunActive, latestRun, runModelName, runStateLabel, runStateTone } from '../../lib/runState';
import { useSession } from '../../state/session';
import { useNow } from '../../state/useNow';
import { useAutomationRuns, useRunLog } from '../../state/useRunLog';
import styles from './RunPage.module.scss';

const STEP_ICONS: Record<StepIcon, Icon> = {
  command: TerminalIcon,
  file: FileIcon,
  edit: PencilIcon,
  search: SearchIcon,
  github: MarkGithubIcon,
  browser: BrowserIcon,
  setup: GearIcon,
  push: RepoPushIcon,
  think: LightBulbIcon,
  report: ReportIcon,
  tool: ToolsIcon,
};

const STATE_ICONS: Partial<Record<string, Icon>> = {
  queued: ClockIcon,
  waiting_for_user: CommentDiscussionIcon,
  completed: CheckCircleIcon,
  idle: CheckCircleIcon,
  failed: XCircleIcon,
  timed_out: StopwatchIcon,
  cancelled: CircleSlashIcon,
};

/** How close to the bottom of the page still counts as following the run. */
const FOLLOW_SLACK_PX = 96;

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const runDate = (iso: string, seconds = false) => {
  const ms = Date.parse(iso);
  return Number.isNaN(ms)
    ? 'Unknown time'
    : new Date(ms).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        second: seconds ? '2-digit' : undefined,
      });
};
const credits = (amount: number) =>
  `${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} AI credits`;

function Time({ at }: { at: string }) {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return null;
  return (
    <time className={styles.time} dateTime={at} title={new Date(ms).toLocaleString()}>
      {clock(ms)}
    </time>
  );
}

/** A run's state as a Primer State label, with a live dot while GitHub works on it. */
function RunState({ state }: { state: string }) {
  const StateIcon = STATE_ICONS[state];
  return (
    <span className={cx(styles.state, styles[`state-${runStateTone(state)}`])}>
      {state === 'in_progress' ? <span className={styles.liveDot} aria-hidden="true" /> : null}
      {StateIcon ? <StateIcon size={16} /> : null}
      {runStateLabel(state)}
    </span>
  );
}

/** Patch lines colored like a diff: additions, removals, and the file headers between them. */
function PatchOutput({ text }: { text: string }) {
  return text.split('\n').map((line, index) => (
    <span
      // Lines repeat, so their position is the only stable key.
      key={index}
      className={cx(
        styles.line,
        line.startsWith('***') ? styles.diffMeta : line.startsWith('+') ? styles.diffAdd : line.startsWith('-') && styles.diffRemove,
      )}
    >
      {line}
    </span>
  ));
}

function StepStatus({ status, live }: { status: 'running' | 'done' | 'failed'; live: boolean }) {
  // A step still open when the run ended never reported how it went.
  if (status === 'running' && !live) return null;
  if (status === 'running') {
    return (
      <>
        <Spinner size="sm" />
        <span className="visually-hidden">Running</span>
      </>
    );
  }
  return status === 'failed' ? (
    <XIcon size={16} className={styles.failed} aria-label="Failed" />
  ) : (
    <CheckIcon size={16} className={styles.done} aria-label="Done" />
  );
}

function ToolStep({
  step,
  live,
  githubUrl,
  onInspect,
}: {
  step: Extract<RunStep, { kind: 'tool' }>;
  live: boolean;
  githubUrl?: string;
  onInspect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const StepGlyph = STEP_ICONS[step.icon];
  const command = step.icon === 'command' && step.detail ? step.detail : undefined;
  return (
    <li className={cx(styles.item, styles.condensed)}>
      <span
        className={cx(styles.badge, step.status === 'failed' && styles.badgeFailed, step.icon === 'report' && styles.badgeAttention)}
        aria-hidden="true"
      >
        <StepGlyph size={16} />
      </span>
      <details
        className={styles.disclosure}
        open={open}
        onToggle={(event) => {
          const next = event.currentTarget.open;
          setOpen(next);
          if (next) onInspect();
        }}
      >
        <summary className={styles.summaryRow}>
          <span className={cx(styles.stepTitle, step.icon === 'report' && styles.attention)}>{step.title}</span>
          {step.detail ? <code className={styles.stepDetail}>{step.detail}</code> : null}
          <span className={styles.rowEnd}>
            <StepStatus status={step.status} live={live} />
            <Time at={step.at} />
            <ChevronRightIcon size={16} className={styles.chevron} aria-hidden="true" />
          </span>
        </summary>
        {open ? (
          <div className={styles.stepBody}>
            {step.output || command ? (
              <pre className={styles.output} tabIndex={0} aria-label={`Output of ${step.title}`}>
                <code>
                  {command ? <span className={cx(styles.line, styles.command)}>{`$ ${command}`}</span> : null}
                  {step.icon === 'edit' ? (
                    <PatchOutput text={step.output} />
                  ) : step.output ? (
                    <span className={styles.line}>{step.output}</span>
                  ) : null}
                </code>
              </pre>
            ) : (
              <p className={styles.quiet}>{step.status === 'running' ? 'No output yet.' : 'This step returned no output.'}</p>
            )}
            {step.truncated ? (
              <p className={styles.quiet}>
                Showing the first {OUTPUT_LIMIT / 1024} KB.
                {githubUrl ? (
                  <>
                    {' '}
                    <a href={githubUrl} target="_blank" rel="noopener noreferrer">
                      See all of it on GitHub
                    </a>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
        ) : null}
      </details>
    </li>
  );
}

/** One line of the timeline. Everything in it is the agent's own output, shown as text or safe Markdown. */
const Step = memo(function Step({
  step,
  live,
  githubUrl,
  onInspect,
}: {
  step: RunStep;
  /** The run is still going, so steps without a result are still running. */
  live: boolean;
  githubUrl?: string;
  onInspect: () => void;
}) {
  switch (step.kind) {
    case 'tool':
      return <ToolStep step={step} live={live} githubUrl={githubUrl} onInspect={onInspect} />;
    case 'prompt':
      return (
        <li className={styles.item}>
          <span className={styles.badgeLarge} aria-hidden="true">
            <NoteIcon size={16} />
          </span>
          <details className={cx(styles.disclosure, styles.instructions)}>
            <summary className={styles.summaryRow}>
              <span className={styles.instructionsTitle}>Instructions</span>
              <span className={styles.quiet}>The automation’s prompt for this run</span>
              <span className={styles.rowEnd}>
                <Time at={step.at} />
                <ChevronRightIcon size={16} className={styles.chevron} aria-hidden="true" />
              </span>
            </summary>
            <div className={styles.instructionsBody}>
              <MarkdownPreview source={step.text} />
            </div>
          </details>
        </li>
      );
    case 'message':
      return (
        <li className={styles.item}>
          <span className={cx(styles.badgeLarge, styles.copilot)} aria-hidden="true">
            <CopilotIcon size={16} />
          </span>
          <div className={styles.message}>
            <p className={styles.author}>
              <strong>Copilot</strong>
              <Time at={step.at} />
            </p>
            <MarkdownPreview source={step.text} />
          </div>
        </li>
      );
    case 'info':
      return (
        <li className={cx(styles.item, styles.condensed)}>
          <span className={cx(styles.badge, step.tone === 'danger' && styles.badgeFailed)} aria-hidden="true">
            {step.tone === 'danger' ? <AlertIcon size={16} /> : <InfoIcon size={16} />}
          </span>
          <p className={cx(styles.info, step.tone === 'danger' && styles.infoDanger)}>
            <span>{step.text}</span>
            <span className={styles.rowEnd}>
              <Time at={step.at} />
            </span>
          </p>
        </li>
      );
  }
});

/** Follows one automation's runs: its status, what Copilot did step by step, and what it's doing now. */
export function RunPage({ item, taskId: startTaskId, onExit }: { item: ListedAutomation; taskId?: string; onExit: () => void }) {
  const { session } = useSession();
  const { client } = session;
  const { automation, repo } = item;
  const owner = repo.owner.login;
  const [chosen, setChosen] = useState(startTaskId);
  const [attempt, setAttempt] = useState(0);
  const runs = useAutomationRuns(client, owner, repo.name, automation.id, attempt);
  const listed = runs.runs ?? [];
  const taskId = chosen ?? latestRun(listed)?.id;
  const view = useRunLog(client, owner, repo.name, taskId, attempt);

  const task = view?.task;
  const runSession = view?.session;
  const state = task?.state ?? listed.find((run) => run.id === taskId)?.state;
  const waiting = view?.waiting ?? false;
  const loading = taskId !== undefined && view === undefined;
  // The run's state arrives before its activity, which takes a few seconds for a long run.
  const loadingLog = view?.session !== undefined && !view.logRead;
  const active = loading || waiting || isRunActive(state);
  const now = useNow(active);
  const startedAt = runSession?.created_at ?? task?.created_at;
  const startMs = startedAt ? Date.parse(startedAt) : NaN;
  const endIso = runSession?.completed_at ?? (isRunActive(state) ? undefined : task?.updated_at);
  const endMs = endIso ? Date.parse(endIso) : now;
  const elapsed = Number.isNaN(startMs) || Number.isNaN(endMs) ? undefined : Math.max(0, endMs - startMs);
  const model = runModelName(runSession?.model);
  const steps = view?.log.steps ?? [];
  const tail = steps.at(-1);
  const githubUrl = task?.html_url;

  // Follow the newest activity while the run is live, until the reader scrolls up or opens a step to read it.
  const following = useRef<boolean | undefined>(undefined);
  const [detached, setDetached] = useState(false);
  const known = task !== undefined || waiting;
  const liveAtStart = waiting || isRunActive(task?.state);

  useEffect(() => {
    if (following.current === undefined && known) following.current = liveAtStart;
  }, [known, liveAtStart]);

  useEffect(() => {
    const onScroll = () => {
      if (following.current === undefined) return;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - FOLLOW_SLACK_PX;
      following.current = atBottom;
      setDetached(!atBottom);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (following.current) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
  }, [steps.length, tail, active, known]);

  const onInspect = useCallback(() => {
    if (!following.current) return;
    following.current = false;
    setDetached(true);
  }, []);

  const jumpToLatest = () => {
    following.current = true;
    setDetached(false);
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
  };

  const choose = (next: string) => {
    if (next === taskId) return;
    following.current = undefined;
    setDetached(false);
    setChosen(next);
    window.scrollTo({ top: 0 });
  };

  // Triggers can start several runs within the same minute, even the same second, so those show the second and the
  // start of the run's ID, which its page on GitHub has too.
  const minutes = listed.map((run) => runDate(run.created_at));
  const options: DropdownOption[] = listed.map((run, index) => {
    const shared = minutes.indexOf(minutes[index]) !== minutes.lastIndexOf(minutes[index]);
    return {
      value: run.id,
      label: shared ? runDate(run.created_at, true) : minutes[index],
      description: shared ? `Run ${run.id.slice(0, 8)}` : undefined,
      hint: runStateLabel(run.id === taskId && state ? state : run.state),
    };
  });
  if (taskId && !listed.some((run) => run.id === taskId)) {
    options.unshift({
      value: taskId,
      label: task ? runDate(task.created_at) : runs.runs === undefined ? 'Loading…' : 'Just started',
      hint: state ? runStateLabel(state) : undefined,
    });
  }

  let ending: ReactNode = null;
  if (loadingLog) {
    ending = null;
  } else if (view && active) {
    const text = waiting
      ? 'GitHub is creating this run'
      : state === 'queued'
        ? 'Waiting for GitHub to start the run'
        : state === 'waiting_for_user'
          ? 'Copilot is waiting for your reply on GitHub'
          : 'Copilot is working';
    ending = (
      <li className={cx(styles.item, styles.liveItem)}>
        <span className={cx(styles.badgeLarge, styles.liveBadge)} aria-hidden="true">
          <CopilotAnimation size={24} />
        </span>
        <p className={styles.liveText} role="status">
          {text}
          {state === 'waiting_for_user' ? '.' : <WorkingDots />}
        </p>
      </li>
    );
  } else if (view && state && task) {
    const tone = runStateTone(state);
    const EndIcon = tone === 'success' ? CheckIcon : tone === 'danger' ? XIcon : CircleSlashIcon;
    ending = (
      <li className={styles.item}>
        <span className={cx(styles.badgeLarge, styles[`end-${tone}`])} aria-hidden="true">
          <EndIcon size={16} />
        </span>
        <p className={styles.endText}>
          <strong>{runStateLabel(state)}</strong>
          {elapsed !== undefined ? <span className={styles.quiet}>after {formatDuration(elapsed)}</span> : null}
          {endIso ? (
            <span className={styles.rowEnd}>
              <Time at={endIso} />
            </span>
          ) : null}
        </p>
      </li>
    );
  }

  const neverRan = runs.runs !== undefined && listed.length === 0 && !startTaskId;

  return (
    <>
      <PageHeader
        title={automation.name}
        description={repo.full_name}
        onBack={onExit}
        backLabel="Automations"
        aside={
          options.length > 0 ? (
            <div className={styles.headerActions}>
              <Dropdown
                variant="button"
                prefix="Run:"
                aria-label="Choose a run"
                title="Runs"
                options={options}
                value={taskId ?? ''}
                onChange={choose}
                menuWidth={280}
                align="end"
              />
              {githubUrl ? (
                <ButtonLink href={githubUrl} target="_blank" rel="noopener noreferrer" icon={<LinkExternalIcon size={16} />}>
                  Open on GitHub
                </ButtonLink>
              ) : null}
            </div>
          ) : null
        }
      />

      {runs.error && !taskId ? (
        <Callout
          tone="danger"
          title="Couldn’t load this automation’s runs"
          action={
            <Button size="sm" icon={<SyncIcon size={16} />} onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          }
        >
          {runs.error}
        </Callout>
      ) : null}

      {neverRan ? (
        <div className={styles.empty}>
          <EmptyState icon={<CopilotIcon size={24} />} title="This automation hasn’t run yet">
            Its runs show up here once one starts, from a trigger or from Run in the automations list.
          </EmptyState>
        </div>
      ) : null}

      {!taskId && runs.runs === undefined && !runs.error ? (
        <div className={styles.loading} aria-busy="true" aria-label="Loading runs">
          <Skeleton width="30%" />
          <Skeleton width="55%" />
        </div>
      ) : null}

      {taskId ? (
        <div className={styles.run}>
          <section className={styles.summary} aria-label="Run status">
            <span aria-live="polite">{waiting ? <RunState state="queued" /> : state ? <RunState state={state} /> : null}</span>
            <p className={styles.facts}>
              {startedAt ? (
                <span>
                  Started{' '}
                  <time dateTime={startedAt} title={new Date(startMs).toLocaleString()}>
                    {relativeTime(startedAt, now)}
                  </time>
                </span>
              ) : null}
              {elapsed !== undefined ? (
                <span className={styles.figure}>
                  {isRunActive(state) ? `Running for ${formatDuration(elapsed)}` : `Took ${formatDuration(elapsed)}`}
                </span>
              ) : null}
              {model ? <span>{model}</span> : null}
              {runSession?.aiCredits !== undefined ? (
                <span className={styles.figure}>
                  {credits(runSession.aiCredits)}
                  {isRunActive(state) ? ' so far' : ''}
                </span>
              ) : null}
            </p>
            {task?.branch ? (
              <p className={styles.branch}>
                <GitBranchIcon size={16} aria-hidden="true" />
                <code className={styles.ref}>{task.branch.head}</code>
                into
                <code className={styles.ref}>{task.branch.base}</code>
              </p>
            ) : null}
          </section>

          {runSession?.error ? (
            <Callout tone="danger" title="The run stopped with an error">
              {runSession.error}
            </Callout>
          ) : null}
          {view?.error ? (
            <Callout
              tone="warning"
              title="Couldn’t read this run"
              live
              action={
                <Button size="sm" icon={<SyncIcon size={16} />} onClick={() => setAttempt((value) => value + 1)}>
                  Try again
                </Button>
              }
            >
              {view.error}
            </Callout>
          ) : null}
          {view?.logError ? (
            <Callout
              tone="warning"
              title="Couldn’t read this run’s activity"
              live
              action={
                <Button size="sm" icon={<SyncIcon size={16} />} onClick={() => setAttempt((value) => value + 1)}>
                  Try again
                </Button>
              }
            >
              {view.logError}
            </Callout>
          ) : null}

          <section className={styles.activity} aria-label="Run activity">
            {loading || loadingLog ? (
              <div className={styles.loading} aria-busy="true" aria-label="Loading the run’s activity">
                <Skeleton width="45%" />
                <Skeleton width="70%" />
                <Skeleton width="60%" />
              </div>
            ) : null}
            {view && !loadingLog && steps.length === 0 && !active && !view.error && !view.logError ? (
              <p className={styles.quiet}>GitHub recorded no activity for this run.</p>
            ) : null}
            <ol className={styles.timeline}>
              {steps.map((step) => (
                <Step key={`${step.kind}:${step.id}`} step={step} live={active} githubUrl={githubUrl} onInspect={onInspect} />
              ))}
              {ending}
            </ol>
            {active && detached ? (
              <div className={styles.jump}>
                <Button size="sm" icon={<ArrowDownIcon size={16} />} onClick={jumpToLatest}>
                  Jump to latest
                </Button>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}
    </>
  );
}
