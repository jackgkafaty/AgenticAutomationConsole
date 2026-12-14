import { CheckCircleFillIcon, DownloadIcon, PauseIcon, PlayIcon, StopIcon } from '@primer/octicons-react';
import type { ReactNode } from 'react';
import { formatDuration, plural } from '../../lib/format';
import type { JobItem, JobRunner } from '../../state/useJobRunner';
import { useNow } from '../../state/useNow';
import { Button } from '../ui/Button';
import { Callout, ProgressBar, Spinner, StatusMark } from '../ui/Feedback';
import { LedgerTable } from './LedgerTable';
import styles from './Run.module.scss';

/** Live progress for a bulk run, with pause, stop, review-on-error, and a per-repository ledger. */
export function RunProgress({
  runner,
  noun,
  nounPlural,
  activeVerb,
  doneVerb,
  onExport,
  footer,
  resultLabel = 'Automation ID',
  rowAction,
  pace,
}: {
  runner: JobRunner;
  /** Singular noun for the items being changed, such as "automation". */
  noun: string;
  /** The noun's plural when adding an "s" isn't right. */
  nounPlural?: string;
  /** For example "Creating" or "Deleting". */
  activeVerb: string;
  /** For example "created" or "deleted". */
  doneVerb: string;
  onExport: () => void;
  footer?: ReactNode;
  /** Names the ID each result carries, such as "Task ID" for runs. */
  resultLabel?: string;
  /** A control for one result, such as a button that opens the run it started. */
  rowAction?: (item: JobItem) => ReactNode;
  /** How requests are paced, when it isn't one request per item. */
  pace?: string;
}) {
  const { state, counts, isActive } = runner;
  const now = useNow(isActive || state.wait !== null);
  const startedAt = state.startedAt ?? now;
  const elapsed = Math.max(0, (state.finishedAt ?? now) - startedAt);
  const remaining = counts.total - counts.processed;
  const perItem = counts.processed > 0 ? elapsed / counts.processed : 500;
  const inFlight = state.items.filter((item) => item.status === 'running');
  const problems = counts.failed + counts.uncertain;

  const headline =
    state.phase === 'completed'
      ? problems === 0
        ? 'Finished'
        : 'Finished with problems'
      : state.phase === 'stopped'
        ? 'Stopped'
        : state.phase === 'paused'
          ? 'Paused'
          : state.phase === 'review'
            ? 'Waiting for your decision'
            : `${activeVerb} ${plural(counts.total, noun, nounPlural)}`;

  return (
    <div className={styles.run}>
      <section className={styles.runPanel} aria-label="Run progress">
        <div className={styles.runHeadline}>
          <h2 className={styles.runTitle}>
            {state.phase === 'running' ? <Spinner size="md" /> : null}
            {state.phase === 'completed' && problems === 0 ? <CheckCircleFillIcon size={20} aria-hidden="true" /> : null}
            {headline}
          </h2>
          <p className={styles.runFigures}>
            <strong>{counts.processed.toLocaleString()}</strong> of {counts.total.toLocaleString()} processed ·{' '}
            {formatDuration(elapsed)}
            {isActive && remaining > 0 ? ` · about ${formatDuration(remaining * perItem)} left` : ''}
          </p>
        </div>

        <ProgressBar
          label="Run progress"
          total={counts.total}
          valueText={`${counts.processed} of ${counts.total} processed`}
          segments={[
            { value: counts.succeeded, tone: 'success' },
            { value: counts.skipped, tone: 'neutral' },
            { value: counts.uncertain, tone: 'warning' },
            { value: counts.failed, tone: 'danger' },
          ]}
        />

        <ul className={styles.runCounts}>
          <li>
            <StatusMark status="succeeded" label={`${counts.succeeded.toLocaleString()} ${doneVerb}`} />
          </li>
          <li>
            <StatusMark status="failed" label={`${counts.failed.toLocaleString()} failed`} />
          </li>
          {counts.uncertain > 0 ? (
            <li>
              <StatusMark status="uncertain" label={`${counts.uncertain.toLocaleString()} unconfirmed`} />
            </li>
          ) : null}
          {counts.skipped > 0 ? (
            <li>
              <StatusMark status="skipped" label={`${counts.skipped.toLocaleString()} skipped`} />
            </li>
          ) : null}
          {remaining > 0 ? (
            <li>
              <StatusMark status="pending" label={`${remaining.toLocaleString()} waiting`} />
            </li>
          ) : null}
        </ul>

        {inFlight.length > 0 && state.phase === 'running' ? (
          <p className={styles.runNote}>
            {inFlight.length === 1 ? (
              <>
                {activeVerb} in <span className={styles.current}>{inFlight[0]?.label}</span>.
              </>
            ) : (
              <>
                {activeVerb} in {inFlight.length} repositories at once.
              </>
            )}{' '}
            {pace ?? `Up to ${runner.concurrency} run in parallel, paced to stay within GitHub’s rate limits.`}
          </p>
        ) : null}

        {state.wait ? (
          <Callout tone="warning" live title="Waiting for GitHub’s rate limit">
            {state.wait.reason} Resuming in {formatDuration(Math.max(0, state.wait.until - now))}.
          </Callout>
        ) : null}

        {state.review ? (
          <Callout tone="danger" live title={`GitHub rejected the request for ${state.review.label}`}>
            {state.review.message} The same problem will likely affect other repositories. Continue anyway (later
            rejections are recorded without pausing), or stop and fix the configuration?
          </Callout>
        ) : null}

        {state.phase === 'stopped' && state.haltReason ? (
          <Callout tone="warning" live title="The run stopped">
            {state.haltReason} {remaining === 0 && counts.skipped > 0 ? 'Repositories that weren’t reached are marked Skipped.' : ''}
          </Callout>
        ) : null}

        {state.phase === 'completed' ? (
          problems === 0 ? (
            <Callout tone="success" live title={`All done: ${counts.succeeded.toLocaleString()} ${doneVerb}`}>
              {counts.skipped > 0 ? `${plural(counts.skipped, 'repository', 'repositories')} needed no change.` : null}
            </Callout>
          ) : (
            <Callout tone="warning" live title={`${plural(problems, 'repository', 'repositories')} need attention`}>
              {counts.succeeded.toLocaleString()} {doneVerb}, {counts.failed.toLocaleString()} failed
              {counts.uncertain > 0 ? `, ${counts.uncertain.toLocaleString()} unconfirmed` : ''}. Filter the results below or
              download the report.
            </Callout>
          )
        ) : null}

        <div className={styles.runControls}>
          {state.phase === 'running' ? (
            <Button icon={<PauseIcon size={16} />} onClick={runner.pause} disabled={state.pauseRequested}>
              {state.pauseRequested ? 'Pausing after the ones in progress…' : 'Pause'}
            </Button>
          ) : null}
          {state.phase === 'paused' ? (
            <Button variant="primary" icon={<PlayIcon size={16} />} onClick={runner.resume}>
              Resume
            </Button>
          ) : null}
          {state.phase === 'review' ? (
            <Button variant="primary" icon={<PlayIcon size={16} />} onClick={runner.continueAfterReview}>
              Continue with the rest
            </Button>
          ) : null}
          {isActive ? (
            <Button variant="danger" icon={<StopIcon size={16} />} onClick={runner.stop} disabled={state.stopRequested}>
              {state.stopRequested ? 'Stopping…' : 'Stop'}
            </Button>
          ) : null}
          {!isActive && state.phase !== 'idle' ? (
            <Button variant="primary" icon={<DownloadIcon size={16} />} onClick={onExport}>
              Download report (CSV)
            </Button>
          ) : null}
          {!isActive ? footer : null}
        </div>
      </section>

      <LedgerTable
        title="Results"
        rows={state.items.map((item) => ({
          key: item.key,
          repo: item.label,
          href: item.href,
          group: item.status,
          status: <StatusMark status={item.status} />,
          detail: item.detail,
          meta:
            [item.subject ? `“${item.subject}”` : null, item.resultId ? `${resultLabel} ${item.resultId}` : null]
              .filter(Boolean)
              .join(' · ') || undefined,
          action: rowAction?.(item),
        }))}
        groups={[
          { value: 'failed', label: 'Failed' },
          { value: 'uncertain', label: 'Unconfirmed' },
          { value: 'running', label: 'In progress' },
          { value: 'succeeded', label: 'Done' },
          { value: 'skipped', label: 'Skipped' },
          { value: 'pending', label: 'Waiting' },
        ]}
      />
    </div>
  );
}
