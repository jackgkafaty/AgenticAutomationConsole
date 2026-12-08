import { ChevronRightIcon, LinkExternalIcon, SearchIcon } from '@primer/octicons-react';
import { type FormEvent, useEffect, useState } from 'react';
import { GitHubApiError, isAbortError } from '../../api/client';
import { describeError } from '../../api/errors';
import { getOrganization, listUserOrganizations } from '../../api/github';
import type { OrganizationSummary } from '../../api/types';
import { Button } from '../../components/ui/Button';
import { Callout, Skeleton, Spinner } from '../../components/ui/Feedback';
import { SearchInput, TextInput } from '../../components/ui/Form';
import { avatarUrl } from '../../lib/format';
import { parseOrgInput } from '../../lib/org';
import type { Account, Session } from '../../state/session';
import styles from './Connect.module.scss';

/** Past this many organizations, the list gets a filter box. */
const FILTER_FROM = 7;

/**
 * After signing in: the organizations the account belongs to, to choose the one to work in, or any other by name.
 * Choosing one checks it with GitHub before the console opens.
 */
export function OrganizationPicker({
  account,
  onConnected,
  onSignOut,
}: {
  account: Account;
  onConnected: (session: Session) => void;
  onSignOut: () => void;
}) {
  const [orgs, setOrgs] = useState<{ list?: OrganizationSummary[]; error?: string }>({});
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string>();
  const [choosing, setChoosing] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; ssoUrl?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listUserOrganizations(account.client, { signal: controller.signal, rateLimitRetries: 0 })
      .then((list) => setOrgs({ list: [...list].sort((a, b) => a.login.localeCompare(b.login)) }))
      .catch((error: unknown) => {
        if (!isAbortError(error)) setOrgs({ list: [], error: describeError(error) });
      });
    return () => controller.abort();
  }, [account.client]);

  const choose = async (login: string) => {
    setChoosing(login);
    setFailure(null);
    try {
      // Choosing never waits out a rate limit, which can take up to an hour; it says when to try again instead.
      const org = await getOrganization(account.client, login, { rateLimitRetries: 0 });
      onConnected({ ...account, org });
    } catch (error) {
      setFailure({
        message: describeError(error, 'organization'),
        ssoUrl: error instanceof GitHubApiError ? error.ssoUrl : undefined,
      });
      setChoosing(null);
    }
  };

  const submitTyped = (event: FormEvent) => {
    event.preventDefault();
    const result = parseOrgInput(typed);
    if (!result.ok) {
      setTypedError(result.error);
      return;
    }
    setTypedError(undefined);
    void choose(result.org);
  };

  const needle = query.trim().toLowerCase();
  const visible = (orgs.list ?? []).filter(
    (org) => !needle || org.login.toLowerCase().includes(needle) || org.description?.toLowerCase().includes(needle),
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Choose an organization</h1>
        <p className={styles.who}>
          <span className={styles.whoAccount}>
            <img
              className={styles.whoAvatar}
              src={avatarUrl(account.user.avatar_url, 40)}
              alt=""
              width={20}
              height={20}
              referrerPolicy="no-referrer"
            />
            Signed in as <strong>{account.user.login}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <button type="button" className={styles.textButton} disabled={choosing !== null} onClick={onSignOut}>
            Sign out
          </button>
        </p>
      </header>

      <section className={styles.orgCard} aria-label="Your organizations" aria-busy={orgs.list === undefined}>
        {(orgs.list?.length ?? 0) >= FILTER_FROM ? (
          <div className={styles.orgFilter}>
            <SearchInput
              icon={<SearchIcon size={16} />}
              type="search"
              name="organization-filter"
              value={query}
              placeholder="Filter organizations"
              aria-label="Filter organizations"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        ) : null}

        {orgs.list === undefined ? (
          <div className={styles.orgLoading} aria-label="Loading your organizations">
            <Skeleton width="70%" />
            <Skeleton width="55%" />
            <Skeleton width="62%" />
          </div>
        ) : visible.length > 0 ? (
          <ul className={styles.orgList}>
            {visible.map((org) => (
              <li key={org.id}>
                <button
                  type="button"
                  className={styles.orgRow}
                  disabled={choosing !== null}
                  aria-label={`Open ${org.login}`}
                  onClick={() => void choose(org.login)}
                >
                  <img src={avatarUrl(org.avatar_url, 64)} alt="" width={32} height={32} referrerPolicy="no-referrer" />
                  <span className={styles.orgText}>
                    <span className={styles.orgLogin}>{org.login}</span>
                    {org.description ? <span className={styles.orgDescription}>{org.description}</span> : null}
                  </span>
                  {choosing === org.login ? <Spinner size="sm" label={`Opening ${org.login}`} /> : <ChevronRightIcon size={16} />}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.orgEmpty}>
            {orgs.error
              ? `GitHub didn’t list your organizations: ${orgs.error}`
              : needle
                ? 'No organizations match.'
                : 'GitHub listed no organizations for this account. Enter one below.'}
          </p>
        )}

        <form className={styles.manual} onSubmit={submitTyped} noValidate>
          <label className={styles.manualLabel} htmlFor="organization-name">
            Another organization
          </label>
          <div className={styles.manualRow}>
            <TextInput
              id="organization-name"
              value={typed}
              placeholder="Name or github.com address"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-invalid={typedError ? true : undefined}
              aria-describedby={typedError ? 'organization-name-error' : undefined}
              onChange={(event) => setTyped(event.target.value)}
            />
            <Button type="submit" disabled={choosing !== null}>
              Open
            </Button>
          </div>
          {typedError ? (
            <p id="organization-name-error" className={styles.manualError}>
              {typedError}
            </p>
          ) : null}
        </form>
      </section>

      {failure ? (
        <Callout tone="danger" live title="Couldn’t open this organization">
          {failure.message}{' '}
          {failure.ssoUrl ? (
            <a href={failure.ssoUrl} target="_blank" rel="noopener noreferrer">
              Authorize for single sign-on <LinkExternalIcon size={12} />
            </a>
          ) : null}
        </Callout>
      ) : null}
    </div>
  );
}
