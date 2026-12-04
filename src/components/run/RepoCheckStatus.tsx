import { SearchIcon, StopIcon, SyncIcon } from '@primer/octicons-react';
import type { ReactNode } from 'react';
import { MAX_REQUESTS_PER_SECOND } from '../../api/client';
import { formatDuration, plural } from '../../lib/format';
import { useNow } from '../../state/useNow';
import type { CheckState } from '../../state/useRepoCheck';
import { Button } from '../ui/Button';
import { Callout, ProgressBar, Spinner } from '../ui/Feedback';
import styles from './Run.module.scss';

/** Status of the review-step repository check: quick results, an optional full check, and its progress. */
export function RepoCheckStatus<Row>({
  state,
  total,
  quickTitle,
  quickNote,
  quickLoading,
  fullLabel,
  fullDisabled = false,
  errorTitle = 'Couldn’t check the repositories',
  offerFullCheckOnError = false,
  onFullCheck,
  onStop,
  onRetry,
}: {
  state: CheckState<Row>;
  total: number;
  quickTitle: string;
  quickNote: ReactNode;
  /** Replaces the default "looking up" line while the quick pass runs. */
  quickLoading?: string;
  /** Leave out, with onFullCheck, when the quick pass is already complete and there's nothing more to check. */
  fullLabel?: string;
  /** Holds the full check back, for example while the repository list is still loading. */
  fullDisabled?: boolean;
  errorTitle?: string;
  /** Offers the full check next to "Try again" when the quick pass fails and nothing falls back automatically. */
  offerFullCheckOnError?: boolean;
  onFullCheck?: () => void;
  onStop: () => void;
  onRetry: () => void;
}) {
  const now = useNow(state.status === 'full');
  const estimate = formatDuration((total / MAX_REQUESTS_PER_SECOND) * 1000);
  const fullButton =
    onFullCheck && fullLabel ? (
      <Button size="sm" icon={<SearchIcon size={16} />} disabled={fullDisabled} onClick={onFullCheck}>
        {fullLabel} (about {estimate})
      </Button>
    ) : null;

  if (state.status === 'quick') {
    return (
      <p className={styles.checkLine} role="status">
        <Spinner size="sm" />{' '}
        {quickLoading ?? `Looking up existing automations across ${plural(total, 'repository', 'repositories')}…`}
      </p>
    );
  }

  if (state.status === 'full') {
    const elapsed = Math.max(1, now - state.startedAt);
    const perItem = state.completed > 0 ? elapsed / state.completed : 1000 / MAX_REQUESTS_PER_SECOND;
    const left = (state.total - state.completed) * perItem;
    return (
      <div className={styles.checkPanel}>
        <ProgressBar
          label="Repository checks"
          total={state.total}
          segments={[{ value: state.completed, tone: 'accent' }]}
          valueText={`${state.completed} of ${state.total} checked`}
        />
        <div className={styles.checkRow}>
          <p className={styles.checkFigures} aria-live="polite">
            <strong>{state.completed.toLocaleString()}</strong> of {state.total.toLocaleString()} checked
            {state.completed > 0 ? ` · about ${formatDuration(left)} left` : ''} · {MAX_REQUESTS_PER_SECOND} requests per second
          </p>
          <Button size="sm" variant="ghost" icon={<StopIcon size={16} />} onClick={onStop}>
            Stop checking
          </Button>
        </div>
        {state.waiting ? <Callout tone="warning">Waiting for GitHub’s rate limit before continuing.</Callout> : null}
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <Callout
        tone="danger"
        live
        title={errorTitle}
        action={
          <>
            <Button size="sm" icon={<SyncIcon size={16} />} onClick={onRetry}>
              Try again
            </Button>
            {offerFullCheckOnError ? fullButton : null}
          </>
        }
      >
        {state.message}
      </Callout>
    );
  }

  if (state.status === 'ready' && state.mode === 'quick') {
    return (
      <Callout tone="info" title={quickTitle} action={fullButton}>
        {quickNote}
      </Callout>
    );
  }

  if (state.status === 'ready' && state.mode === 'full') {
    return (
      <Callout tone={state.note ? 'warning' : 'success'} title={`Checked all ${plural(total, 'repository', 'repositories')} individually`}>
        {state.note}
      </Callout>
    );
  }

  return null;
}
