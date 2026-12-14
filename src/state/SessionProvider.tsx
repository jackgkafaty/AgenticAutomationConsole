import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { isAbortError } from '../api/client';
import { describeError } from '../api/errors';
import { listOrgRepositories } from '../api/github';
import type { Repository } from '../api/types';
import { prefetchModelCatalog } from './modelCatalog';
import { type RepoState, type Session, SessionContext } from './session';
import { useBranchProtection } from './useBranchProtection';
import { usePropertyStore } from './usePropertyStore';

const LOADING: RepoState = { status: 'loading', repos: [], page: 0 };

/**
 * Holds the signed-in session, loads every visible organization repository in the background, and reads the
 * organization's custom property definitions.
 */
export function SessionProvider({
  session,
  setBusy,
  children,
}: {
  session: Session;
  setBusy: (busy: boolean) => void;
  children: ReactNode;
}) {
  const [repos, setRepos] = useState<RepoState>(LOADING);
  const [reloadKey, setReloadKey] = useState(0);
  const protection = useBranchProtection(session.client, `aac-protection:${session.user.login}@${session.org.login}`);
  const { ensure: ensureProtection } = protection;
  const properties = usePropertyStore(session, setRepos);

  // Which models the organization enables is read as soon as it's connected, so the model picker shows them right away.
  useEffect(() => {
    prefetchModelCatalog(session.client, session.org.login);
  }, [session.client, session.org.login]);

  // GitHub's repository list doesn't include branch protection, so once it loads, every repository is checked in the
  // background (rows on screen go first), and filters and exports use those answers.
  useEffect(() => {
    if (repos.status === 'loading') return undefined;
    return ensureProtection(repos.repos);
  }, [repos.status, repos.repos, ensureProtection]);

  useEffect(() => {
    const controller = new AbortController();
    let failed = false;
    // Pages can arrive out of order, so keep them by page number and flatten in order.
    const pages: Repository[][] = [];
    listOrgRepositories(session.client, session.org.login, {
      signal: controller.signal,
      onPage: (items, progress) => {
        // Pages already in flight when another page failed must not turn the error back into loading.
        if (failed) return;
        pages[progress.page - 1] = items;
        setRepos({
          status: 'loading',
          repos: pages.flat(),
          page: progress.pagesLoaded,
          lastPage: progress.lastPage,
        });
      },
    })
      .then((all) => setRepos((previous) => ({ ...previous, status: 'ready', repos: all, error: undefined })))
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        failed = true;
        // Parallel page requests keep going after one fails, so stop the rest.
        controller.abort();
        setRepos((previous) => ({ ...previous, status: 'error', error: describeError(error, 'organization') }));
      });
    return () => controller.abort();
  }, [session, reloadKey]);

  const reloadRepos = useCallback(() => {
    setRepos(LOADING);
    setReloadKey((key) => key + 1);
  }, []);

  const value = useMemo(
    () => ({ session, repos, reloadRepos, protection, properties, setBusy }),
    [session, repos, reloadRepos, protection, properties, setBusy],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
