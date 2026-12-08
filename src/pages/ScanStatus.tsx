import { AlertIcon, ClockIcon, RepoIcon } from '@primer/octicons-react';
import { useMemo } from 'react';
import { Spinner } from '../components/ui/Feedback';
import { repoEligibility } from '../lib/eligibility';
import { plural } from '../lib/format';
import { isAnswered } from '../state/protectionQueue';
import { useSession } from '../state/session';
import type { AutomationInventory } from '../state/useAutomationInventory';
import styles from './shell.module.scss';

/**
 * What's running, visible from every page: repositories loading, the background branch protection check, your
 * automations loading, and "Check every repository". With none of those running, the repository count.
 */
export function ScanStatus({ inventory }: { inventory: AutomationInventory }) {
  const { repos, protection } = useSession();
  const eligible = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible).length, [repos.repos]);
  const protectionChecked = useMemo(
    () => repos.repos.reduce((count, repo) => (isAnswered(protection.statuses.get(repo.id)) ? count + 1 : count), 0),
    [repos.repos, protection.statuses],
  );
  const check = inventory.check.state;
  const loaded = repos.repos.length.toLocaleString();
  const checkingProtection = repos.status !== 'loading' && protectionChecked < repos.repos.length;
  const loadingYours = check.status === 'quick' || (check.status === 'error' && inventory.direct !== null && !inventory.direct.finished);
  const busy = checkingProtection || loadingYours || check.status === 'full';

  return (
    <div className={styles.scanStatus}>
      {repos.status === 'loading' ? (
        <span className={styles.scanItem}>
          <Spinner size="sm" />
          <span className={styles.scanText}>
            Loading repositories: {loaded} so far
            {repos.lastPage ? ` (page ${repos.page.toLocaleString()} of ${repos.lastPage.toLocaleString()})` : ''}
          </span>
        </span>
      ) : repos.status === 'error' ? (
        <span className={styles.scanItem}>
          <AlertIcon size={16} className={styles.scanWarning} />
          <span className={styles.scanText}>Repositories stopped loading at {loaded}</span>
        </span>
      ) : busy ? null : (
        <span className={styles.scanItem}>
          <RepoIcon size={16} />
          <span className={styles.scanText}>
            {plural(repos.repos.length, 'repository', 'repositories')} · {eligible.toLocaleString()} eligible
          </span>
        </span>
      )}
      {checkingProtection ? (
        <span className={styles.scanItem} title={protection.pause?.detail}>
          {protection.pause ? (
            <ClockIcon size={16} className={protection.pause.givingWay ? undefined : styles.scanWarning} aria-hidden="true" />
          ) : (
            <Spinner size="sm" />
          )}
          <span className={styles.scanText}>
            Branch protection: {protectionChecked.toLocaleString()} of {loaded}
            {protection.pause ? (
              <>
                <span className={protection.pause.givingWay ? undefined : styles.scanPaused} aria-hidden="true">
                  {' '}
                  · {protection.pause.summary}
                </span>
                <span className="visually-hidden">. {protection.pause.detail}</span>
              </>
            ) : null}
          </span>
        </span>
      ) : null}
      {loadingYours ? (
        <span className={styles.scanItem}>
          <Spinner size="sm" />
          <span className={styles.scanText}>
            Your automations: {inventory.items.length.toLocaleString()}
            {inventory.direct
              ? ` · ${inventory.direct.checked.toLocaleString()} of ${inventory.direct.total.toLocaleString()} checked`
              : ' so far'}
          </span>
        </span>
      ) : null}
      {check.status === 'full' ? (
        <span className={styles.scanItem}>
          <Spinner size="sm" />
          <span className={styles.scanText}>
            Checking {check.completed.toLocaleString()} of {check.total.toLocaleString()}
          </span>
        </span>
      ) : null}
    </div>
  );
}
