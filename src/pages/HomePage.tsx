import {
  AlertIcon,
  ChevronRightIcon,
  PencilIcon,
  PlusIcon,
  RepoIcon,
  SyncIcon,
  TrashIcon,
} from '@primer/octicons-react';
import { useEffect, useMemo, useRef } from 'react';
import { Button } from '../components/ui/Button';
import { Callout, Spinner } from '../components/ui/Feedback';
import { repoEligibility } from '../lib/eligibility';
import { avatarUrl, cx, plural } from '../lib/format';
import { TOKEN_KIND_LABELS, useSession } from '../state/session';
import styles from './shell.module.scss';

export type ActionView = 'create' | 'edit' | 'delete';

const ACTIONS: { view: ActionView; title: string; description: string; icon: typeof PlusIcon; tone?: 'primary' | 'danger' }[] = [
  {
    view: 'create',
    title: 'Create automation',
    description: 'Configure an automation once, then deploy it to one repository or hundreds.',
    icon: PlusIcon,
    tone: 'primary',
  },
  {
    view: 'edit',
    title: 'Edit automation',
    description: 'Pick one of the agent automations in this organization, then change its prompt, triggers, model, or permissions.',
    icon: PencilIcon,
  },
  {
    view: 'delete',
    title: 'Delete automation',
    description: 'Find an automation by its exact name, then remove it from every repository where it exists.',
    icon: TrashIcon,
    tone: 'danger',
  },
];

export function HomePage({ onSelect }: { onSelect: (view: ActionView) => void }) {
  const { session, repos, reloadRepos } = useSession();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const eligibleCount = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible).length, [repos.repos]);
  const missingRepoScope = session.oauthScopes !== null && session.tokenKind === 'classic' && !session.oauthScopes.includes('repo');

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <div className={styles.home}>
      <header className={styles.orgHeader}>
        <img src={avatarUrl(session.org.avatar_url, 96)} alt="" width={48} height={48} referrerPolicy="no-referrer" />
        <div>
          <h1 ref={headingRef} tabIndex={-1}>
            {session.org.name || session.org.login}
          </h1>
          <p className={styles.orgMeta}>
            <a href={session.org.html_url} target="_blank" rel="noopener noreferrer">
              github.com/{session.org.login}
            </a>
            <span aria-live="polite">
              {repos.status === 'loading' ? (
                <>
                  <Spinner size="sm" /> Loading repositories: {repos.repos.length.toLocaleString()} so far
                </>
              ) : repos.status === 'ready' ? (
                <>
                  <RepoIcon size={16} aria-hidden="true" /> {plural(repos.repos.length, 'repository', 'repositories')} ·{' '}
                  {eligibleCount.toLocaleString()} eligible for automations
                </>
              ) : (
                <>
                  <AlertIcon size={16} aria-hidden="true" /> Repositories didn’t load
                </>
              )}
            </span>
          </p>
        </div>
      </header>

      {missingRepoScope ? (
        <Callout tone="warning" title="This token is missing the repo scope">
          Classic tokens need the <code>repo</code> scope for automation requests. Sign out and connect with an updated token.
        </Callout>
      ) : null}
      {repos.status === 'error' ? (
        <Callout
          tone="danger"
          title="Couldn’t load the organization’s repositories"
          action={
            <Button size="sm" icon={<SyncIcon size={16} />} onClick={reloadRepos}>
              Try again
            </Button>
          }
        >
          {repos.error}
        </Callout>
      ) : null}

      <section aria-labelledby="actions-heading">
        <h2 id="actions-heading" className={styles.sectionTitle}>
          What do you want to do?
        </h2>
        <ul className={styles.actionList}>
          {ACTIONS.map(({ view, title, description, icon: Icon, tone }) => (
            <li key={view}>
              <button type="button" className={styles.action} onClick={() => onSelect(view)}>
                <span
                  className={cx(
                    styles.actionIcon,
                    tone === 'primary' && styles.actionIconPrimary,
                    tone === 'danger' && styles.actionIconDanger,
                  )}
                  aria-hidden="true"
                >
                  <Icon size={20} />
                </span>
                <span className={styles.actionText}>
                  <span className={styles.actionTitle}>{title}</span>
                  <span className={styles.actionDescription}>{description}</span>
                </span>
                <ChevronRightIcon size={20} className={styles.actionChevron} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <p className={styles.signedIn}>
        Signed in as <strong>{session.user.login}</strong> with a {TOKEN_KIND_LABELS[session.tokenKind].toLowerCase()}. The token
        is kept in memory only.
      </p>
    </div>
  );
}
