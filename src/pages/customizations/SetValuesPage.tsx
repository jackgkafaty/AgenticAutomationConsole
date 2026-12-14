import { LinkExternalIcon, LockIcon, PencilIcon, RepoIcon, SearchIcon, SyncIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollRail } from '../../components/ui/ScrollRail';
import { PROPERTY_VALUES_BATCH } from '../../api/github';
import type { PropertyAssignment, Repository } from '../../api/types';
import { PropertyAccessNotice } from '../../components/properties/PropertyAccessNotice';
import { PropertyColumnsButton } from '../../components/properties/PropertyColumnsButton';
import { PropertyFilter } from '../../components/properties/PropertyFilter';
import { PropertyValueLabels } from '../../components/properties/PropertyValueLabels';
import { RunProgress } from '../../components/run/RunProgress';
import { Button } from '../../components/ui/Button';
import { Callout, Skeleton, Spinner } from '../../components/ui/Feedback';
import { SearchInput } from '../../components/ui/Form';
import { PageHeader, Pagination } from '../../components/ui/Layout';
import {
  formatValue,
  lacksPropertyScope,
  matchesPropertyFilter,
  NO_PROPERTY_FILTER,
  propertyColor,
  type PropertyFilterValue,
  type ValuesPlan,
  valuesAfterWrite,
} from '../../lib/customProperties';
import { visibilityOf } from '../../lib/eligibility';
import { cx, downloadText, plural, toCsv } from '../../lib/format';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import { useJobRunner } from '../../state/useJobRunner';
import { usePropertyColumns } from '../../state/usePropertyColumns';
import pageStyles from '../pages.module.scss';
import styles from './customizations.module.scss';
import { EditPropertiesDialog } from './EditPropertiesDialog';
import { PARALLEL_REQUESTS, setValuesTasks, VALUES_CONCURRENCY } from './plan';

const PAGE_SIZE = 50;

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
      aria-label="Select the repositories on this page"
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

/**
 * Sets custom property values on many repositories at once, like GitHub's Set values page: select repositories, then
 * Edit properties. Values come with the repository list already loaded, so browsing and filtering make no requests, and
 * writes go 30 repositories to a request.
 */
export function SetValuesPage({ focus }: { focus?: string }) {
  const { session, repos, properties, setBusy, reloadRepos } = useSession();
  const { client } = session;
  const org = session.org.login;
  const { schema } = properties;
  const definitions = schema.definitions;
  const { columns, choose: chooseColumns } = usePropertyColumns(org, definitions, repos.repos);
  const runner = useJobRunner({ concurrency: VALUES_CONCURRENCY });
  const [query, setQuery] = useState('');
  const [propertyFilter, setPropertyFilter] = useState<PropertyFilterValue>(NO_PROPERTY_FILTER);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const [editing, setEditing] = useState<readonly Repository[] | null>(null);
  const [lastRun, setLastRun] = useState<PropertyAssignment[]>([]);
  const gridWrap = useRef<HTMLDivElement>(null);
  const readOnly = lacksPropertyScope(session.oauthScopes);
  const editBlocked = readOnly ? 'Needs the admin:org scope; see the note above' : undefined;

  useEffect(() => {
    setBusy(runner.isActive);
  }, [runner.isActive, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);

  const filteringByProperty = definitions.some((definition) => definition.property_name === propertyFilter.property);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return repos.repos.filter(
      (repo) =>
        (!needle || repo.name.toLowerCase().includes(needle) || (repo.description ?? '').toLowerCase().includes(needle)) &&
        matchesPropertyFilter(repo, propertyFilter, definitions),
    );
  }, [repos.repos, query, propertyFilter, definitions]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const rows = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const pageSelected = rows.filter((repo) => selected.has(repo.id)).length;
  const chosen = useMemo(() => repos.repos.filter((repo) => selected.has(repo.id)), [repos.repos, selected]);
  const narrowed = query.trim() !== '' || filteringByProperty;
  const loading = repos.status === 'loading';
  const unselectedVisible = visible.some((repo) => !selected.has(repo.id));
  const valuePages = Math.max(1, Math.ceil(repos.repos.length / 100));

  const select = (list: readonly Repository[], on: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous);
      for (const repo of list) {
        if (on) next.add(repo.id);
        else next.delete(repo.id);
      }
      return next;
    });

  const apply = (assignments: PropertyAssignment[], plan: ValuesPlan) => {
    setEditing(null);
    setLastRun(assignments);
    window.scrollTo({ top: 0 });
    void runner.start(
      setValuesTasks(client, org, plan.change, plan.unchanged, assignments, (written) => {
        properties.applyValues(new Map(written.map((repo) => [repo.id, valuesAfterWrite(repo.custom_properties, assignments, definitions)])));
      }),
    );
  };

  const exportReport = () => {
    const report: string[][] = [['Repository', 'Result', 'Details', ...lastRun.map((assignment) => assignment.property_name)]];
    const values = lastRun.map((assignment) => (assignment.value === null ? 'Unset' : formatValue(assignment.value)));
    for (const item of runner.state.items) report.push([item.label, humanize(item.status), item.detail ?? '', ...values]);
    downloadText(`custom-property-values-${org}-${new Date().toISOString().slice(0, 10)}.csv`, `\uFEFF${toCsv(report)}`);
  };

  const header = (
    <PageHeader
      title="Set values"
      description="Select repositories, then choose Edit properties to set values on all of them at once."
      aside={
        runner.state.phase === 'idle' ? (
          <div className={pageStyles.headerActions}>
            <Button
              icon={<SyncIcon size={16} />}
              loading={schema.refreshingValues}
              disabled={loading}
              title={`Reads every repository’s values again from GitHub (${plural(valuePages, 'request')}), for changes made outside this console.`}
              onClick={() => void properties.refreshValues()}
            >
              Refresh values
            </Button>
          </div>
        ) : null
      }
    />
  );

  if (runner.state.phase !== 'idle') {
    return (
      <>
        {header}
        <RunProgress
          runner={runner}
          noun="repository"
          nounPlural="repositories"
          activeVerb="Updating"
          doneVerb="updated"
          pace={`${PROPERTY_VALUES_BATCH} repositories go in each request, ${PARALLEL_REQUESTS} requests at a time, paced to stay within GitHub’s rate limits.`}
          onExport={exportReport}
          footer={
            <Button
              variant="primary"
              onClick={() => {
                runner.reset();
                setSelected(new Set());
              }}
            >
              Back to repositories
            </Button>
          }
        />
      </>
    );
  }

  return (
    <>
      {header}

      <PropertyAccessNotice />
      {schema.valuesError ? (
        <Callout tone="warning" title="Couldn’t read the values again">
          {schema.valuesError} The values shown are from when the repositories loaded.
        </Callout>
      ) : null}
      {repos.status === 'error' ? (
        <Callout
          tone="danger"
          title="Repositories didn’t finish loading"
          action={
            <Button size="sm" icon={<SyncIcon size={16} />} onClick={reloadRepos}>
              Retry
            </Button>
          }
        >
          {repos.error}
        </Callout>
      ) : null}

      <div className={pageStyles.inventory}>
        <div className={styles.toolbar}>
          <SearchInput
            icon={<SearchIcon size={16} />}
            type="search"
            aria-label="Search repositories"
            placeholder="Search repositories"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
          <PropertyFilter
            definitions={definitions}
            repos={repos.repos}
            filter={propertyFilter}
            onChange={(next) => {
              setPropertyFilter(next);
              setPage(1);
            }}
          />
          {definitions.length > 0 ? <PropertyColumnsButton definitions={definitions} columns={columns} onChoose={chooseColumns} /> : null}
        </div>

        <section className={pageStyles.box} aria-label="Repositories">
          <div className={cx(pageStyles.boxHeader, chosen.length > 0 && pageStyles.boxHeaderSelected)}>
            <span className={pageStyles.boxHeaderText} aria-live="polite">
              {chosen.length > 0
                ? `${chosen.length.toLocaleString()} of ${plural(repos.repos.length, 'repository', 'repositories')} selected`
                : narrowed
                  ? `${visible.length.toLocaleString()} of ${plural(repos.repos.length, 'repository', 'repositories')} match`
                  : plural(repos.repos.length, 'repository', 'repositories')}
            </span>
            <div className={pageStyles.boxHeaderActions}>
              {unselectedVisible ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={loading}
                  title={loading ? 'Available once every repository has loaded' : undefined}
                  onClick={() => select(visible, true)}
                >
                  {narrowed ? `Select ${visible.length.toLocaleString()} matching` : `Select all ${visible.length.toLocaleString()}`}
                </Button>
              ) : null}
              {chosen.length > 0 ? (
                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="primary"
                icon={<PencilIcon size={16} />}
                disabled={readOnly || chosen.length === 0 || definitions.length === 0}
                title={editBlocked ?? (chosen.length === 0 ? 'Select repositories first' : undefined)}
                onClick={() => setEditing(chosen)}
              >
                Edit properties
              </Button>
            </div>
          </div>

          {loading ? (
            <div className={styles.status} role="status">
              <Spinner size="sm" />
              Loading repositories: {repos.repos.length.toLocaleString()} so far
              {repos.lastPage ? ` (${repos.page} of ${repos.lastPage} pages)` : ''}.
            </div>
          ) : null}

          <ScrollRail target={gridWrap} edge="top" />
          <div ref={gridWrap} className={styles.gridWrap}>
            <table className={styles.grid}>
              <caption className="visually-hidden">Repositories in {org} and their custom property values</caption>
              <thead>
                <tr>
                  <th scope="col" className={styles.selectCell}>
                    <PageCheckbox
                      checked={rows.length > 0 && pageSelected === rows.length}
                      indeterminate={pageSelected > 0 && pageSelected < rows.length}
                      disabled={rows.length === 0}
                      onChange={(on) => select(rows, on)}
                    />
                  </th>
                  <th scope="col" className={styles.repoColumn}>
                    Repository
                  </th>
                  {columns.map((definition) => (
                    <th key={definition.property_name} scope="col" className={styles.valueColumn}>
                      {definition.property_name}
                    </th>
                  ))}
                  <th scope="col" className={styles.actionColumn}>
                    <span className="visually-hidden">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((repo) => {
                  const checked = selected.has(repo.id);
                  const visibility = visibilityOf(repo);
                  const inputId = `values-repo-${repo.id}`;
                  return (
                    <tr key={repo.id} className={cx(checked && styles.rowSelected)}>
                      <td className={styles.selectCell}>
                        <input
                          id={inputId}
                          type="checkbox"
                          checked={checked}
                          onChange={(event) => select([repo], event.target.checked)}
                        />
                      </td>
                      <td className={styles.repoColumn}>
                        <div className={styles.repoLine}>
                          {visibility === 'public' ? (
                            <RepoIcon size={16} className={styles.repoIcon} aria-label="Public" />
                          ) : (
                            <LockIcon size={16} className={styles.repoIcon} aria-label={visibility === 'internal' ? 'Internal' : 'Private'} />
                          )}
                          <label htmlFor={inputId} className={styles.repoName} title={repo.description ?? undefined}>
                            {repo.name}
                          </label>
                          <a
                            className={styles.externalLink}
                            href={repo.html_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${repo.full_name} on GitHub`}
                          >
                            <LinkExternalIcon size={12} />
                          </a>
                        </div>
                      </td>
                      {columns.map((definition) => (
                        <td key={definition.property_name} className={styles.valueColumn}>
                          <PropertyValueLabels repo={repo} definition={definition} color={propertyColor(definitions.indexOf(definition))} />
                        </td>
                      ))}
                      <td className={styles.actionColumn}>
                        <Button
                          size="sm"
                          icon={<PencilIcon size={16} />}
                          aria-label={`Edit the properties of ${repo.full_name}`}
                          disabled={readOnly || definitions.length === 0}
                          title={editBlocked}
                          onClick={() => setEditing([repo])}
                        >
                          Edit
                        </Button>
                      </td>
                    </tr>
                  );
                })}
                {loading && rows.length < PAGE_SIZE
                  ? Array.from({ length: Math.min(4, PAGE_SIZE - rows.length) }, (_, index) => (
                      <tr key={`skeleton-${index}`} aria-hidden="true">
                        <td className={styles.selectCell} />
                        <td>
                          <Skeleton width="40%" />
                        </td>
                        {columns.map((definition) => (
                          <td key={definition.property_name}>
                            <Skeleton width="3rem" />
                          </td>
                        ))}
                        <td />
                      </tr>
                    ))
                  : null}
              </tbody>
            </table>
          </div>
          <ScrollRail target={gridWrap} />
          {rows.length === 0 && !loading ? (
            <p className={pageStyles.boxEmpty}>
              {repos.repos.length === 0 ? `This token can’t see any repositories in ${org}.` : 'No repositories match these filters.'}
            </p>
          ) : null}
          {visible.length > PAGE_SIZE ? (
            <Pagination page={currentPage} pageCount={pageCount} total={visible.length} pageSize={PAGE_SIZE} noun="repositories" onChange={setPage} />
          ) : null}
        </section>
      </div>

      <EditPropertiesDialog
        open={editing !== null}
        repos={editing ?? []}
        definitions={definitions}
        focus={focus}
        onClose={() => setEditing(null)}
        onApply={apply}
      />
    </>
  );
}
