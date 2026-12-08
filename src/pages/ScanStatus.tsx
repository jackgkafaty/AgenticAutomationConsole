import { AlertIcon, ClockIcon, RepoIcon } from '@primer/octicons-react';
import { useMemo } from 'react';
import { Spinner } from '../components/ui/Feedback';
import { repoEligibility } from '../lib/eligibility';
import { plural } from '../lib/format';
import { isAnswered } from '../state/protectionQueue';
import { useSession } from '../state/session';
import type { AutomationInventory } from '../state/useAutomationInventory';
import styles from './shell.module.scss';

/** Repository loading, the background branch protection check, and "Check every repository", visible from every page. */
export function ScanStatus({ inventory }: { inventory: AutomationInventory }) {
  const { repos, protection } = useSession();
  const eligible = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible).length, [repos.repos]);
  const protectionChecked = useMemo(
    () => repos.repos.reduce((count, repo) => (isAnswered(protection.statuses.get(repo.id)) ? count + 1 : count), 0),
    [repos.repos, protection.statuses],
  );
  const check = inventory.check.state;
  const loaded = repos.repos.length.toLocaleString();

  return (
    <div className={styles.scanStatus}>
      {repos.status === 'loading' ? (
        <span className={styles.scanItem}>
          <Spinner size="sm" />
          Loading repositories: {loaded} so far
          {repos.lastPage ? ` (page ${repos.page.toLocaleString()} of ${repos.lastPage.toLocaleString()})` : ''}
        </span>
      ) : repos.status === 'error' ? (
        <span className={styles.scanItem}>
          <AlertIcon size={16} className={styles.scanWarning} />
          Repositories stopped loading at {loaded}
        </span>
      ) : (
        <span className={styles.scanItem}>
          <RepoIcon size={16} />
          {plural(repos.repos.length, 'repository', 'repositories')} · {eligible.toLocaleString()} eligible
        </span>
      )}
      {repos.status !== 'loading' && protectionChecked < repos.repos.length ? (
        <span className={styles.scanItem} title={protection.pause?.detail}>
          {protection.pause ? (
            <ClockIcon size={16} className={protection.pause.givingWay ? undefined : styles.scanWarning} aria-hidden="true" />
          ) : (
            <Spinner size="sm" />
          )}
          Branch protection: {protectionChecked.toLocaleString()} of {loaded}
          {protection.pause ? (
            <>
              <span className={protection.pause.givingWay ? undefined : styles.scanPaused} aria-hidden="true">
                · {protection.pause.summary}
              </span>
              <span className="visually-hidden">. {protection.pause.detail}</span>
            </>
          ) : null}
        </span>
      ) : null}
      {check.status === 'quick' || (check.status === 'error' && inventory.direct && !inventory.direct.finished) ? (
        <span className={styles.scanItem}>
          <Spinner size="sm" />
          Your automations: {inventory.items.length.toLocaleString()} so far
          {inventory.direct
            ? ` · ${inventory.direct.checked.toLocaleString()} of ${inventory.direct.total.toLocaleString()} repositories checked`
            : ''}
        </span>
      ) : null}
      {check.status === 'full' ? (
        <span className={styles.scanItem}>
          <Spinner size="sm" />
          Checking {check.completed.toLocaleString()} of {check.total.toLocaleString()}
        </span>
      ) : null}
    </div>
  );
}
