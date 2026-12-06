import {
  DownloadIcon,
  LinkExternalIcon,
  LockIcon,
  RepoIcon,
  SearchIcon,
  ShieldCheckIcon,
  SyncIcon,
} from '@primer/octicons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isAbortError } from '../../api/client';
import type { Repository } from '../../api/types';
import { accessLabel, type Eligibility, repoEligibility, visibilityOf } from '../../lib/eligibility';
import { cx, downloadText, plural, relativeTime, toCsv } from '../../lib/format';
import { useSession } from '../../state/session';
import { isAnswered } from '../../state/protectionQueue';
import type { ProtectionAnswer, ProtectionStatus } from '../../state/useBranchProtection';
import { Button } from '../ui/Button';
import { Dropdown, type DropdownOption } from '../ui/Dropdown';
import { Badge, Callout, EmptyState, Skeleton, Spinner } from '../ui/Feedback';
import { SearchInput, Segmented } from '../ui/Form';
import { Pagination } from '../ui/Layout';
import styles from './RepoPicker.module.scss';

export const REPOS_PER_PAGE = 50;

type Filter = 'all' | 'eligible' | 'selected' | 'ineligible';
type ProtectionFilter = 'any' | 'yes' | 'no';

const PROTECTION_FILTERS: DropdownOption[] = [
  { value: 'any', label: 'Any' },
  { value: 'yes', label: 'Yes', description: 'A classic rule or a ruleset protects a branch' },
  { value: 'no', label: 'No', description: 'No branch is protected' },
];

const CSV_COLUMNS = ['Repository', 'Description', 'Visibility', 'Your access', 'Last push', 'Branch protection', 'Eligibility', 'URL'];
const PROTECTION_LABELS: Record<ProtectionAnswer, string> = { yes: 'Yes', no: 'No', unknown: 'Unknown' };

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** The table's columns, with the full name, the exact last push time, and the address added for use outside the app. */
function csvRow(repo: Repository, eligibility: Eligibility | undefined, protection: ProtectionAnswer | undefined): string[] {
  return [
    repo.full_name,
    repo.description ?? '',
    capitalize(visibilityOf(repo)),
    accessLabel(repo),
    repo.pushed_at ?? '',
    PROTECTION_LABELS[protection ?? 'unknown'],
    eligibility?.eligible ? 'Eligible' : (eligibility?.reason ?? ''),
    repo.html_url,
  ];
}

function PageCheckbox({
  checked,
  indeterminate,
  disabled,
  onChange,
}: {
  checked: boolean;
  indeterminate: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      name="select-page"
      aria-label="Select eligible repositories on this page"
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

/** Yes when any branch is protected, by a classic branch protection rule or a ruleset. */
function ProtectionCell({ status }: { status: ProtectionStatus | undefined }) {
  if (status === 'yes') {
    return (
      <span className={styles.protectedYes}>
        <ShieldCheckIcon size={16} aria-hidden="true" />
        Yes
      </span>
    );
  }
  if (status === 'no') return <span className={styles.protectedNo}>No</span>;
  if (status === 'unknown') {
    return (
      <span className={styles.reason} title="Couldn’t read this repository’s branches. The token needs Contents read access.">
        Unknown
      </span>
    );
  }
  return (
    <span role="status" aria-label="Checking branch protection">
      <Skeleton width="2.5rem" />
    </span>
  );
}

const NO_SELECTION: ReadonlySet<number> = new Set();

/** Lists every repository the token can see in the organization, 50 per page. `view` mode only lists them. */
export function RepoPicker({
  mode,
  selected = NO_SELECTION,
  onChange,
}: {
  mode: 'multiple' | 'single' | 'view';
  selected?: ReadonlySet<number>;
  onChange?: (next: Set<number>) => void;
}) {
  const selectable = mode !== 'view';
  const { repos, reloadRepos, session, protection } = useSession();
  const { ensure: ensureProtection, settle: settleProtection } = protection;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(mode === 'single' ? 'eligible' : 'all');
  const [protectionFilter, setProtectionFilter] = useState<ProtectionFilter>('any');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState<readonly Repository[] | null>(null);
  const exportRun = useRef<AbortController | null>(null);

  // Leaving the page cancels an export that's still waiting for branch protection answers.
  useEffect(() => {
    return () => exportRun.current?.abort();
  }, []);

  const eligibility = useMemo(() => new Map(repos.repos.map((repo) => [repo.id, repoEligibility(repo)])), [repos.repos]);
  const isEligible = (repo: Repository) => eligibility.get(repo.id)?.eligible ?? false;
  const inSegment = useCallback(
    (repo: Repository) => {
      if (filter === 'eligible') return eligibility.get(repo.id)?.eligible ?? false;
      if (filter === 'ineligible') return !eligibility.get(repo.id)?.eligible;
      if (filter === 'selected') return selected.has(repo.id);
      return true;
    },
    [filter, eligibility, selected],
  );

  const searchMatches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return repos.repos;
    return repos.repos.filter(
      (repo) => repo.name.toLowerCase().includes(needle) || (repo.description ?? '').toLowerCase().includes(needle),
    );
  }, [repos.repos, query]);

  // The session checks every repository in the background; filtering moves the matching ones to the front of the line.
  useEffect(() => {
    if (protectionFilter === 'any') return undefined;
    const cancel = ensureProtection(searchMatches, { first: true });
    return cancel;
  }, [protectionFilter, ensureProtection, searchMatches]);

  const protectionProgress = useMemo(() => {
    if (protectionFilter === 'any') return null;
    let checked = 0;
    let unknown = 0;
    for (const repo of searchMatches) {
      const status = protection.statuses.get(repo.id);
      if (status === 'unknown') unknown += 1;
      if (isAnswered(status)) checked += 1;
    }
    return { checked, unknown, total: searchMatches.length, done: checked === searchMatches.length };
  }, [protectionFilter, searchMatches, protection.statuses]);

  const matching = useMemo(
    () =>
      protectionFilter === 'any'
        ? searchMatches
        : searchMatches.filter((repo) => protection.statuses.get(repo.id) === protectionFilter),
    [searchMatches, protectionFilter, protection.statuses],
  );
  const protectionPending = protectionProgress !== null && !protectionProgress.done;

  const counts = useMemo(() => {
    let eligibleCount = 0;
    let selectedCount = 0;
    for (const repo of matching) {
      if (eligibility.get(repo.id)?.eligible) eligibleCount += 1;
      if (selected.has(repo.id)) selectedCount += 1;
    }
    return { all: matching.length, eligible: eligibleCount, ineligible: matching.length - eligibleCount, selected: selectedCount };
  }, [matching, eligibility, selected]);

  const visible = useMemo(() => matching.filter(inSegment), [matching, inSegment]);

  const pageCount = Math.max(1, Math.ceil(visible.length / REPOS_PER_PAGE));
  const currentPage = Math.min(page, pageCount);
  const rows = useMemo(
    () => visible.slice((currentPage - 1) * REPOS_PER_PAGE, currentPage * REPOS_PER_PAGE),
    [visible, currentPage],
  );
  // The rows on screen go to the front of the line, ahead of the background check.
  useEffect(() => {
    const cancel = ensureProtection(rows, { first: true });
    return cancel;
  }, [ensureProtection, rows]);
  const pageEligible = rows.filter(isEligible);
  const pageSelected = pageEligible.filter((repo) => selected.has(repo.id)).length;
  const loading = repos.status === 'loading';
  const matchingEligible = matching.filter(isEligible);
  const searching = query.trim() !== '';

  // Exports what the filters show on every page. Branch protection comes from the session's background check; if it's
  // still running, the download waits for those answers instead of asking GitHub again. The protection filter is
  // applied once every answer is in.
  const exportable = useMemo(() => searchMatches.filter(inSegment), [searchMatches, inSegment]);
  const exportProgress = useMemo(() => {
    if (!exporting) return null;
    let checked = 0;
    for (const repo of exporting) if (isAnswered(protection.statuses.get(repo.id))) checked += 1;
    return { checked, total: exporting.length };
  }, [exporting, protection.statuses]);

  const exportCsv = async () => {
    const list = exportable;
    const wanted = protectionFilter;
    const run = new AbortController();
    exportRun.current = run;
    setExporting(list);
    try {
      const answers = await settleProtection(list, run.signal);
      const exported = wanted === 'any' ? list : list.filter((repo) => answers.get(repo.id) === wanted);
      const lines = exported.map((repo) => csvRow(repo, eligibility.get(repo.id), answers.get(repo.id)));
      // The byte order mark lets Excel read descriptions and names as UTF-8.
      downloadText(
        `repositories-${session.org.login}-${new Date().toISOString().slice(0, 10)}.csv`,
        `\uFEFF${toCsv([CSV_COLUMNS, ...lines])}`,
      );
    } catch (error) {
      if (!isAbortError(error)) throw error;
    } finally {
      if (exportRun.current === run) {
        exportRun.current = null;
        setExporting(null);
      }
    }
  };

  const toggle = (repo: Repository, on: boolean) => {
    if (mode === 'single') {
      onChange?.(new Set(on ? [repo.id] : []));
      return;
    }
    const next = new Set(selected);
    if (on) next.add(repo.id);
    else next.delete(repo.id);
    onChange?.(next);
  };

  const setPageSelection = (on: boolean) => {
    const next = new Set(selected);
    for (const repo of pageEligible) {
      if (on) next.add(repo.id);
      else next.delete(repo.id);
    }
    onChange?.(next);
  };

  const selectAllEligible = () => {
    const next = new Set(selected);
    for (const repo of matchingEligible) next.add(repo.id);
    onChange?.(next);
  };

  const totalSelected = selected.size;

  const box = (
    <div className={styles.picker}>
      <div className={styles.toolbar}>
        <div className={styles.searchGroup}>
          <SearchInput
            icon={<SearchIcon size={16} />}
            type="search"
            name="repository-search"
            aria-label="Search repositories"
            placeholder="Search repositories"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
          <Dropdown
            variant="button"
            prefix="Branch protection:"
            aria-label="Filter by branch protection"
            title="Branch protection"
            options={PROTECTION_FILTERS}
            value={protectionFilter}
            onChange={(next) => {
              setProtectionFilter(next as ProtectionFilter);
              setPage(1);
            }}
            menuWidth={256}
          />
        </div>
        <Segmented
          label="Filter repositories"
          value={filter}
          onChange={(next) => {
            setFilter(next);
            setPage(1);
          }}
          options={[
            { value: 'all', label: 'All', count: counts.all },
            { value: 'eligible', label: 'Eligible', count: counts.eligible },
            ...(mode === 'multiple' ? [{ value: 'selected' as const, label: 'Selected', count: counts.selected }] : []),
            { value: 'ineligible', label: 'Not eligible', count: counts.ineligible },
          ]}
        />
        {mode === 'multiple' ? (
          <div className={styles.selectionActions}>
            <span className={styles.selectionCount} aria-live="polite">
              {plural(totalSelected, 'repository', 'repositories')} selected
            </span>
            <Button
              size="sm"
              variant="primary"
              disabled={loading || repos.status === 'error' || protectionPending || matchingEligible.length === 0}
              title={
                loading
                  ? 'Available once every repository has loaded'
                  : protectionPending
                    ? 'Available once branch protection is checked'
                    : undefined
              }
              onClick={selectAllEligible}
            >
              {searching
                ? `Select ${matchingEligible.length.toLocaleString()} matching`
                : `Select all ${matchingEligible.length.toLocaleString()} eligible`}
            </Button>
            <Button size="sm" variant="ghost" disabled={totalSelected === 0} onClick={() => onChange?.(new Set())}>
              Clear
            </Button>
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className={styles.status} role="status">
          <Spinner size="sm" />
          Loading repositories from {session.org.login}: {repos.repos.length.toLocaleString()} so far
          {repos.lastPage ? ` (${repos.page} of ${repos.lastPage} pages)` : ''}.{selectable ? ' Selecting all unlocks when loading finishes.' : ''}
        </div>
      ) : null}
      {protectionProgress && (protectionPending || protectionProgress.unknown > 0) ? (
        <div className={styles.status} role="status">
          {protectionPending ? <Spinner size="sm" /> : null}
          {protectionPending
            ? `The background branch protection check is still running: ${protectionProgress.checked.toLocaleString()} of ${protectionProgress.total.toLocaleString()} repositories answered. Filtering reuses those answers and never asks GitHub twice; the list fills in as the rest arrive.${protection.slowReason ? ` ${protection.slowReason}` : ''}`
            : ''}
          {protectionProgress.unknown > 0
            ? ` ${plural(protectionProgress.unknown, 'repository', 'repositories')} couldn’t be checked and ${protectionProgress.unknown === 1 ? 'isn’t' : 'aren’t'} shown.`
            : ''}
        </div>
      ) : null}
      {repos.status === 'error' ? (
        <div className={styles.status}>
          <Callout
            tone="danger"
            title="Repositories didn’t finish loading"
            action={
              <Button size="sm" icon={<SyncIcon size={16} />} onClick={reloadRepos}>
                Retry
              </Button>
            }
          >
            {repos.error} Only {repos.repos.length.toLocaleString()} repositories loaded{selectable ? ', so selecting all is turned off' : ''}.
          </Callout>
        </div>
      ) : null}

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className="visually-hidden">Repositories in {session.org.login}</caption>
          <thead>
            <tr>
              {selectable ? (
              <th scope="col" className={styles.selectCell}>
                {mode === 'multiple' ? (
                  <PageCheckbox
                    checked={pageEligible.length > 0 && pageSelected === pageEligible.length}
                    indeterminate={pageSelected > 0 && pageSelected < pageEligible.length}
                    disabled={pageEligible.length === 0}
                    onChange={setPageSelection}
                  />
                ) : (
                  <span className="visually-hidden">Select</span>
                )}
              </th>
              ) : null}
              <th scope="col">Repository</th>
              <th scope="col">Visibility</th>
              <th scope="col">Your access</th>
              <th scope="col">Last push</th>
              <th scope="col">Branch protection</th>
              <th scope="col">Eligibility</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((repo) => {
              const status = eligibility.get(repo.id);
              const eligible = status?.eligible ?? false;
              const checked = selected.has(repo.id);
              const inputId = `repo-${repo.id}`;
              const visibility = visibilityOf(repo);
              return (
                <tr key={repo.id} className={cx(checked && styles.rowSelected, !eligible && styles.rowIneligible)}>
                  {selectable ? (
                  <td className={styles.selectCell}>
                    <input
                      id={inputId}
                      type={mode === 'single' ? 'radio' : 'checkbox'}
                      name={mode === 'single' ? 'repository' : undefined}
                      checked={checked}
                      disabled={!eligible}
                      onChange={(event) => toggle(repo, event.target.checked)}
                    />
                  </td>
                  ) : null}
                  <td className={styles.repoCell}>
                    {selectable ? (
                      <label htmlFor={inputId} className={styles.repoName}>
                        {repo.name}
                      </label>
                    ) : (
                      <span className={styles.repoName}>{repo.name}</span>
                    )}
                    <a
                      className={styles.externalLink}
                      href={repo.html_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${repo.full_name} on GitHub`}
                    >
                      <LinkExternalIcon size={12} />
                    </a>
                    {repo.description ? <div className={styles.repoDescription}>{repo.description}</div> : null}
                  </td>
                  <td>
                    <Badge tone={visibility === 'public' ? 'neutral' : 'info'} icon={visibility === 'public' ? undefined : <LockIcon size={12} />}>
                      {capitalize(visibility)}
                    </Badge>
                  </td>
                  <td className={styles.nowrap}>{accessLabel(repo)}</td>
                  <td className={styles.nowrap}>{relativeTime(repo.pushed_at)}</td>
                  <td className={styles.nowrap}>
                    <ProtectionCell status={protection.statuses.get(repo.id)} />
                  </td>
                  <td>{eligible ? <span className={styles.eligible}>Eligible</span> : <span className={styles.reason}>{status?.reason}</span>}</td>
                </tr>
              );
            })}
            {loading && rows.length < REPOS_PER_PAGE
              ? Array.from({ length: Math.min(6, REPOS_PER_PAGE - rows.length) }, (_, index) => (
                  <tr key={`skeleton-${index}`} className={styles.skeletonRow} aria-hidden="true">
                    {selectable ? <td /> : null}
                    <td>
                      <Skeleton width="60%" />
                    </td>
                    <td>
                      <Skeleton width="4rem" />
                    </td>
                    <td>
                      <Skeleton width="3rem" />
                    </td>
                    <td>
                      <Skeleton width="5rem" />
                    </td>
                    <td>
                      <Skeleton width="2.5rem" />
                    </td>
                    <td>
                      <Skeleton width="4rem" />
                    </td>
                  </tr>
                ))
              : null}
          </tbody>
        </table>
      </div>

      {!loading && !protectionPending && visible.length === 0 ? (
        <EmptyState icon={<RepoIcon size={24} />} title={repos.repos.length === 0 ? 'No repositories found' : 'No matching repositories'}>
          {repos.repos.length === 0
            ? `This token can’t see any repositories in ${session.org.login}. Check its repository access.`
            : 'Try a different search or filter.'}
        </EmptyState>
      ) : null}

      <Pagination
        page={currentPage}
        pageCount={pageCount}
        total={visible.length}
        pageSize={REPOS_PER_PAGE}
        noun="repositories"
        onChange={setPage}
      />
    </div>
  );

  if (mode !== 'view') return box;
  return (
    <div className={styles.viewStack}>
      <div className={styles.listActions}>
        {exportProgress && exportProgress.checked < exportProgress.total ? (
          <>
            <span className={styles.exportStatus} role="status">
              <Spinner size="sm" />
              Exporting once branch protection is checked: {exportProgress.checked.toLocaleString()} of{' '}
              {exportProgress.total.toLocaleString()}
            </span>
            <Button size="sm" variant="ghost" onClick={() => exportRun.current?.abort()}>
              Cancel
            </Button>
          </>
        ) : null}
        <Button
          size="sm"
          icon={<DownloadIcon size={16} />}
          loading={exporting !== null}
          disabled={loading || repos.status === 'error' || exportable.length === 0}
          title={
            loading || repos.status === 'error'
              ? 'Available once every repository has loaded'
              : `Download the ${plural(exportable.length, 'repository', 'repositories')} these filters show, with their branch protection`
          }
          onClick={() => void exportCsv()}
        >
          Export CSV
        </Button>
      </div>
      {box}
    </div>
  );
}
