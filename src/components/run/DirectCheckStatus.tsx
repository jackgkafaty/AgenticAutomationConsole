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
  startedAt,
  now,
  searchFirst,
  why,
}: {
  /** Your automations found so far. */
  found: number;
  checked: number;
  total: number;
  /** When checking began, in epoch milliseconds. */
  startedAt: number;
  now: number;
  /** Repositories matching the list's search go first: how far those have got. */
  searchFirst?: SearchFirstProgress | null;
  /** Why repositories are being checked one by one. */
  why: string;
}) {
  const elapsed = now - startedAt;
  const left =
    checked >= ESTIMATE_AFTER_CHECKS && elapsed >= ESTIMATE_AFTER_MS ? ((total - checked) * elapsed) / checked : null;
  return (
    <div className={styles.checkPanel}>
      <ProgressBar
        label="Repositories checked for your automations"
        total={total}
        segments={[{ value: checked, tone: 'accent' }]}
        valueText={`${checked.toLocaleString()} of ${total.toLocaleString()} checked`}
      />
      <div className={styles.checkRow}>
        <p className={styles.checkFigures}>
          <strong>{found.toLocaleString()}</strong> of yours found · <strong>{checked.toLocaleString()}</strong> of{' '}
          {plural(total, 'repository', 'repositories')} checked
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
