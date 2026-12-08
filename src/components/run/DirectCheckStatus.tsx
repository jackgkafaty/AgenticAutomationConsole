import { plural } from '../../lib/format';
import type { SearchFirstProgress } from '../../lib/searchFirstOrder';
import { ProgressBar } from '../ui/Feedback';
import styles from './Run.module.scss';

// Enough repositories and time to estimate what's left from the pace so far.
const ESTIMATE_AFTER_CHECKS = 20;
const ESTIMATE_AFTER_MS = 5_000;

function timeLeft(ms: number): string {
  return ms < 60_000 ? 'less than a minute left' : `about ${plural(Math.round(ms / 60_000), 'minute')} left`;
}

/** Progress of checking each repository for your automations, while GitHub's list of them loads or after it fails. */
export function DirectCheckStatus({
  found,
  checked,
  total,
  listing,
  perSecond,
  failed,
  startedAt,
  now,
  searchFirst,
  why,
}: {
  /** Your automations found so far. */
  found: number;
  checked: number;
  /** Repositories to check; while `listing`, only the ones listed so far. */
  total: number;
  listing: boolean;
  /** Repositories checked a second, recently. */
  perSecond: number;
  /** Repositories that couldn't be checked, even on a second try. */
  failed: number;
  /** When checking began, in epoch milliseconds. */
  startedAt: number;
  now: number;
  /** Repositories matching the list's search go first: how far those have got. */
  searchFirst?: SearchFirstProgress | null;
  /** Why repositories are being checked one by one. */
  why: string;
}) {
  const elapsed = now - startedAt;
  // Only once every repository is listed, from the recent pace.
  const left =
    !listing && perSecond > 0 && checked >= ESTIMATE_AFTER_CHECKS && elapsed >= ESTIMATE_AFTER_MS
      ? ((total - checked) / perSecond) * 1000
      : null;
  return (
    <div className={styles.checkPanel}>
      <ProgressBar
        label="Repositories checked for your automations"
        total={total}
        segments={[{ value: checked, tone: 'accent' }]}
        valueText={`${checked.toLocaleString()} of ${total.toLocaleString()}${listing ? ' listed so far' : ''} checked`}
      />
      <div className={styles.checkRow}>
        <p className={styles.checkFigures}>
          <strong>{found.toLocaleString()}</strong> of yours found · <strong>{checked.toLocaleString()}</strong>{' '}
          {listing
            ? `repositories checked, of ${total.toLocaleString()} listed so far`
            : `of ${plural(total, 'eligible repository', 'eligible repositories')} checked`}
          {failed > 0 ? ` · ${failed.toLocaleString()} couldn’t be checked` : ''}
        </p>
        {left !== null ? <p className={styles.checkFigures}>{timeLeft(left)}</p> : null}
      </div>
      {searchFirst && searchFirst.total > 0 ? (
        <p className={styles.checkFigures}>
          {searchFirst.checked < searchFirst.total ? (
            <>
              Repositories matching “{searchFirst.query}” go first: <strong>{searchFirst.checked.toLocaleString()}</strong> of{' '}
              {searchFirst.total.toLocaleString()} checked
            </>
          ) : (
            `All ${plural(searchFirst.total, 'repository', 'repositories')} matching “${searchFirst.query}” checked`
          )}
        </p>
      ) : null}
      <p className={styles.checkNote}>{why}</p>
    </div>
  );
}
