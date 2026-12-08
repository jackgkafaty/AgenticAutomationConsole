import { AgentIcon, AlertIcon, CheckCircleFillIcon, KeyIcon, ListUnorderedIcon, PlusIcon, RepoIcon, SyncIcon } from '@primer/octicons-react';
import { useMemo } from 'react';
import { Button } from '../components/ui/Button';
import { CopilotAnimation } from '../components/ui/CopilotAnimation';
import { ProgressBar, Spinner } from '../components/ui/Feedback';
import { repoEligibility } from '../lib/eligibility';
import { plural } from '../lib/format';
import { automationType } from '../lib/inventory';
import { TOKEN_KIND_LABELS, useSession } from '../state/session';
import type { AutomationInventory } from '../state/useAutomationInventory';
import styles from './pages.module.scss';

/** The landing page: what the console does, and what it can see in the organization right now. */
export function OverviewPage({
  inventory,
  onView,
  onCreate,
}: {
  inventory: AutomationInventory;
  onView: () => void;
  onCreate: () => void;
}) {
  const { session, repos, reloadRepos } = useSession();
  const org = session.org.login;
  const eligible = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible).length, [repos.repos]);
  const check = inventory.check.state;
  const shared = inventory.items.filter((item) => automationType(item.automation) === 'shared').length;
  const personal = inventory.items.length - shared;
  const loaded = repos.repos.length;

  return (
    <div className={styles.overview}>
      <section className={styles.intro} aria-labelledby="overview-title">
        <CopilotAnimation size={112} />
        <div className={styles.introBody}>
          <h1 id="overview-title" className={styles.introTitle}>
            Agentic Automation Console
          </h1>
          <p className={styles.introText}>
            Manage GitHub Copilot agent automations across {org}’s repositories from one place. View every automation and
            edit, run, or delete it, or create one and deploy it to hundreds of repositories at once.
          </p>
          <p className={styles.introText}>
            Every change is previewed before it’s made, applied one repository at a time, and reported per repository.
          </p>
          <div className={styles.headerActions}>
            <Button icon={<ListUnorderedIcon size={16} />} onClick={onView}>
              View automations
            </Button>
            <Button variant="primary" icon={<PlusIcon size={16} />} onClick={onCreate}>
              Create automation
            </Button>
          </div>
        </div>
      </section>

      <section aria-labelledby="organization-title">
        <h2 id="organization-title" className={styles.sectionHeading}>
          {session.org.name || org}
        </h2>
        <p className={styles.sectionDescription}>What this token can see in {org}, as GitHub reports it.</p>
        <ul className={styles.summaryBox}>
          <li className={styles.summaryRow}>
            <span className={styles.summaryLabel}>
              <RepoIcon size={16} />
              Repositories
            </span>
            <span className={styles.summaryValue}>
              {repos.status === 'loading' ? (
                <>
                  <Spinner size="sm" />
                  {plural(loaded, 'repository', 'repositories')} loaded so far
                  {repos.lastPage ? ` · page ${repos.page.toLocaleString()} of ${repos.lastPage.toLocaleString()}` : ''}
                </>
              ) : repos.status === 'error' ? (
                <>
                  <AlertIcon size={16} className={styles.summaryWarning} />
                  Stopped at {loaded.toLocaleString()}
                  <Button size="sm" icon={<SyncIcon size={16} />} onClick={reloadRepos}>
                    Try again
                  </Button>
                </>
              ) : (
                <>
                  <CheckCircleFillIcon size={16} className={styles.summarySuccess} />
                  {plural(loaded, 'repository', 'repositories')} loaded
                </>
              )}
            </span>
            {repos.status === 'loading' && repos.lastPage ? (
              <div className={styles.summaryProgress}>
                <ProgressBar
                  label="Repository pages loaded"
                  total={repos.lastPage}
                  segments={[{ value: repos.page, tone: 'accent' }]}
                  valueText={`${repos.page} of ${repos.lastPage} pages`}
                />
              </div>
            ) : null}
          </li>
          <li className={styles.summaryRow}>
            <span className={styles.summaryLabel}>
              <CheckCircleFillIcon size={16} />
              Eligible for automations
            </span>
            <span className={styles.summaryValue}>
              {eligible.toLocaleString()} of {loaded.toLocaleString()}
              {repos.status === 'loading' ? ' so far' : ''}
            </span>
          </li>
          <li className={styles.summaryRow}>
            <span className={styles.summaryLabel}>
              <AgentIcon size={16} />
              Automations
            </span>
            <span className={styles.summaryValue}>
              {check.status === 'quick' ? (
                <>
                  <Spinner size="sm" />
                  {inventory.items.length > 0
                    ? `Loading your automations: ${inventory.items.length.toLocaleString()} so far`
                    : 'Loading your automations'}
                </>
              ) : check.status === 'full' ? (
                <>
                  <Spinner size="sm" />
                  {plural(inventory.items.length, 'automation')} so far · checking {check.completed.toLocaleString()} of{' '}
                  {check.total.toLocaleString()} repositories
                </>
              ) : check.status === 'error' ? (
                <>
                  {inventory.direct && !inventory.direct.finished ? (
                    <Spinner size="sm" />
                  ) : (
                    <AlertIcon size={16} className={styles.summaryWarning} />
                  )}
                  {inventory.direct
                    ? inventory.direct.finished
                      ? `${plural(inventory.items.length, 'automation')} you created, from checking each repository`
                      : `${plural(inventory.items.length, 'automation')} so far · checking repositories`
                    : inventory.items.length > 0
                      ? `${plural(inventory.items.length, 'automation')} · stopped loading`
                      : 'Couldn’t load your automations'}
                </>
              ) : (
                <>
                  {plural(inventory.items.length, 'automation')}
                  {check.status === 'ready' ? (check.mode === 'quick' ? ' you created' : ' across every repository') : ''}
                  {inventory.items.length > 0 ? ` · ${shared.toLocaleString()} shared, ${personal.toLocaleString()} personal` : ''}
                </>
              )}
            </span>
          </li>
          <li className={styles.summaryRow}>
            <span className={styles.summaryLabel}>
              <KeyIcon size={16} />
              Signed in
            </span>
            <span className={styles.summaryValue}>
              {session.user.login} · {TOKEN_KIND_LABELS[session.tokenKind]}, kept in memory only
            </span>
          </li>
        </ul>
      </section>
    </div>
  );
}
