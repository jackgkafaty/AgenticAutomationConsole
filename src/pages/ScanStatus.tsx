import { AlertIcon, RepoIcon } from '@primer/octicons-react';
import { useMemo } from 'react';
import { Spinner } from '../components/ui/Feedback';
import { repoEligibility } from '../lib/eligibility';
import { plural } from '../lib/format';
import { useSession } from '../state/session';
import type { AutomationInventory } from '../state/useAutomationInventory';
import styles from './shell.module.scss';

/** Repository loading and the "Check every repository" scan, visible from every page. */
export function ScanStatus({ inventory }: { inventory: AutomationInventory }) {
  const { repos } = useSession();
  const eligible = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible).length, [repos.repos]);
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
      {check.status === 'full' ? (
        <span className={styles.scanItem}>
          <Spinner size="sm" />
          Checking {check.completed.toLocaleString()} of {check.total.toLocaleString()}
        </span>
      ) : null}
    </div>
  );
}
