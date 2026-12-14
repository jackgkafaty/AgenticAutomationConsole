import {
  AgentIcon,
  CheckIcon,
  EyeIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  PulseIcon,
  SearchIcon,
  SyncIcon,
  TrashIcon,
} from '@primer/octicons-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PropertyFilter } from '../components/properties/PropertyFilter';
import { DirectCheckStatus } from '../components/run/DirectCheckStatus';
import { directCheckSummary } from '../lib/directCheckSummary';
import { RepoCheckStatus } from '../components/run/RepoCheckStatus';
import { Button } from '../components/ui/Button';
import { Badge, Callout, EmptyState, Skeleton } from '../components/ui/Feedback';
import { SearchInput, Segmented } from '../components/ui/Form';
import { PageHeader, Pagination } from '../components/ui/Layout';
import { matchesPropertyFilter, NO_PROPERTY_FILTER } from '../lib/customProperties';
import { cx, formatDuration, plural, relativeTime } from '../lib/format';
import { automationType, filterInventory, type InventoryView, type ListedAutomation, repoKey } from '../lib/inventory';
import { CLOUD_AGENT_MODELS, findModel } from '../lib/models';
import { isRunActive, runStateLabel, runStateTone } from '../lib/runState';
import { useSession } from '../state/session';
import type { AutomationInventory } from '../state/useAutomationInventory';
import { useLatestRuns } from '../state/useLatestRuns';
import { useNow } from '../state/useNow';
import { useStatusRefresh } from '../state/useStatusRefresh';
import styles from './pages.module.scss';

const PAGE_SIZE = 50;

// Names come from the published model list, so the list costs no extra request.
const modelName = (id?: string | null) => (id ? (findModel(CLOUD_AGENT_MODELS, id)?.name ?? id) : 'Auto model');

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
      className={styles.rowCheck}
      aria-label="Select the automations on this page"
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

/** Every automation in the organization in one list, with edit, run, and delete on each, and run and delete for a selection. */
export function AutomationsPage({
  inventory,
  view,
  onViewChange,
  selected,
  onSelectedChange,
  onCreate,
  onEdit,
  onRun,
  onViewRun,
  onDelete,
}: {
  inventory: AutomationInventory;
  view: InventoryView;
  onViewChange: (view: InventoryView) => void;
  /** Selected automation IDs. */
  selected: ReadonlySet<string>;
  onSelectedChange: (next: Set<string>) => void;
  onCreate: () => void;
  onEdit: (item: ListedAutomation) => void;
  onRun: (items: ListedAutomation[]) => void;
  /** Opens an automation's run, the newest unless one is given. */
  onViewRun: (item: ListedAutomation, taskId?: string) => void;
  onDelete: (items: ListedAutomation[]) => void;
}) {
  const { session, repos, properties } = useSession();
  const definitions = properties.schema.definitions;
  const { org, check, items, scanErrors } = inventory;
  const [runsKey, setRunsKey] = useState(0);
  const scanning = check.state.status === 'full';
  const loadingYours = check.state.status === 'quick';
  const { loading, direct } = inventory;
  const now = useNow(loading !== null || (direct !== null && !direct.finished));
  const waited = loading ? formatDuration(now - loading.since) : '';
  // What's happening while GitHub's list of yours loads: how long it's taken, and what has shown up meanwhile.
  const loadingLine = !loading
    ? undefined
    : direct?.finished
      ? direct.stoppedBy !== null || direct.checked < direct.total
        ? `Checking repositories directly stopped after ${direct.checked.toLocaleString()} of ${direct.total.toLocaleString()}${direct.stoppedBy ? `: ${direct.stoppedBy}` : '.'} Still waiting for GitHub’s list (${waited}).`
        : `Every eligible repository checked directly: ${plural(items.length, 'automation')} of yours (${waited})${direct.failed > 0 ? `, though ${direct.failed.toLocaleString()} couldn’t be checked` : ''}. GitHub’s list, still loading, can add ones in repositories that aren’t eligible.`
      : loading.pages === 0
        ? `Asking GitHub for your automations (${waited}). With thousands, GitHub takes about 2 minutes to send the first ones.`
        : `Loading your automations: ${items.length.toLocaleString()} so far (${waited}). GitHub sends them in batches, about every 2 minutes with thousands.`;
  // More automations can still show up, so a search or filter only covers the ones found so far.
  const filling = loading !== null || (direct !== null && !direct.finished) || scanning;
  const directSummary = direct?.finished ? directCheckSummary({ ...direct, found: items.length }) : null;
  const isSelected = (item: ListedAutomation) => !item.blocked && selected.has(item.automation.id);

  const sharedCount = items.filter((item) => automationType(item.automation) === 'shared').length;
  const chosen = items.filter(isSelected);
  // Custom property values come from the organization's repository list, which has the latest ones.
  const records = useMemo(() => new Map(repos.repos.map((repo) => [repoKey(repo.full_name), repo])), [repos.repos]);
  const recordFor = (item: ListedAutomation) => records.get(repoKey(item.repo.full_name)) ?? item.repo;
  const itemRepos = useMemo(() => [...new Set(items.map((item) => records.get(repoKey(item.repo.full_name)) ?? item.repo))], [items, records]);
  const propertyFilter = view.property ?? NO_PROPERTY_FILTER;
  const filteringByProperty = definitions.some((definition) => definition.property_name === propertyFilter.property);
  const visible = (
    view.filter === 'selected'
      ? filterInventory(items, view.query, 'all').filter(isSelected)
      : filterInventory(items, view.query, view.filter)
  ).filter((item) => matchesPropertyFilter(recordFor(item), propertyFilter, definitions));
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(view.page, pageCount);
  const pageItems = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  // Refresh status reads the rows on this page again, without reloading the whole list.
  const statusRefresh = useStatusRefresh(session.client, { onUpdate: inventory.applyUpdate, onGone: inventory.markDeleted });
  const statusState = statusRefresh.state;
  const runFor = useLatestRuns(
    session.client,
    pageItems.filter((item) => !item.blocked),
    runsKey,
  );
  const pageSelectable = pageItems.filter((item) => !item.blocked);
  const pageSelected = pageSelectable.filter(isSelected).length;
  const visibleSelectable = visible.filter((item) => !item.blocked);
  const searchText = view.query.trim();
  const narrowed = searchText !== '' || view.filter !== 'all' || filteringByProperty;
  // A search or type filter hides the rest, so the header says so and offers them all back.
  const offerShowAll = narrowed && view.filter !== 'selected' && chosen.length === 0;
  const offerSelectAll =
    view.filter !== 'selected' &&
    visibleSelectable.length > pageSelectable.length &&
    visibleSelectable.some((item) => !selected.has(item.automation.id));

  const setSelection = (targets: readonly ListedAutomation[], on: boolean) => {
    const next = new Set(selected);
    for (const item of targets) {
      if (on) next.add(item.automation.id);
      else next.delete(item.automation.id);
    }
    onSelectedChange(next);
  };

  return (
    <>
      <PageHeader
        title="Automations"
        description={`Copilot agent automations in ${org}. Edit, run, or delete them here.`}
        aside={
          <div className={styles.headerActions}>
            <Button
              icon={statusState.status === 'done' && statusState.recent ? <CheckIcon size={16} /> : <PulseIcon size={16} />}
              loading={statusState.status === 'running'}
              disabled={pageItems.length === 0}
              title="Check the automations on this page again: their latest run, and settings such as whether they’re enabled"
              onClick={() => {
                setRunsKey((value) => value + 1);
                void statusRefresh.refresh(pageItems);
              }}
            >
              Refresh status
            </Button>
            <Button
              icon={<SyncIcon size={16} />}
              disabled={check.state.status === 'quick' || scanning || (direct !== null && !direct.finished)}
              title={inventory.everyRepository ? 'Check every repository again' : 'Load your automations from GitHub again'}
              onClick={() => {
                inventory.reload();
                setRunsKey((value) => value + 1);
              }}
            >
              Reload list
            </Button>
            <span className="visually-hidden" role="status">
              {statusState.status === 'done' && statusState.recent
                ? `Status refreshed for ${plural(statusState.total, 'automation')}.`
                : ''}
            </span>
            <Button variant="primary" icon={<PlusIcon size={16} />} onClick={onCreate}>
              New automation
            </Button>
          </div>
        }
      />

      <div className={styles.stack}>
        {direct && !direct.finished ? (
          <DirectCheckStatus
            found={items.length}
            checked={direct.checked}
            total={direct.total}
            listing={direct.listing}
            perSecond={direct.perSecond}
            failed={direct.failed}
            startedAt={direct.startedAt}
            now={now}
            searchFirst={direct.searchFirst}
          />
        ) : check.state.status === 'error' && direct ? (
          <Callout tone={directSummary?.tone} live title={directSummary?.title}>
            {directSummary?.text}
          </Callout>
        ) : (
          <RepoCheckStatus
            state={check.state}
            total={inventory.eligibleCount}
            quickTitle={`${plural(items.length, 'automation')} you created`}
            quickNote="Shared automations other people created show up when you check every repository."
            quickLoading={loadingLine}
            fullLabel={inventory.reposLoading ? 'Loading repositories…' : 'Check every repository'}
            fullDisabled={inventory.reposLoading}
            errorTitle={items.length > 0 ? `Stopped after ${plural(items.length, 'automation')}` : 'Couldn’t load your automations'}
            offerFullCheckOnError
            onFullCheck={inventory.checkEveryRepository}
            onStop={inventory.stopFull}
            onRetry={inventory.refresh}
          />
        )}
        {statusState.status === 'done' && (statusState.gone > 0 || statusState.failed > 0) ? (
          <Callout
            tone={statusState.failed > 0 ? 'warning' : 'info'}
            title={
              statusState.failed > 0
                ? `Couldn’t refresh the status of ${plural(statusState.failed, 'automation')}`
                : `${plural(statusState.gone, 'automation')} no longer ${statusState.gone === 1 ? 'exists' : 'exist'}`
            }
          >
            {statusState.failed > 0 ? `For example, ${statusState.firstFailure}` : null}
            {statusState.failed > 0 && statusState.gone > 0 ? ' ' : null}
            {statusState.gone > 0
              ? `${statusState.gone === 1 ? 'It was' : `${plural(statusState.gone, 'automation')} were`} deleted outside the console since the list loaded, so ${statusState.gone === 1 ? 'it has' : 'they’ve'} left the list.`
              : null}
          </Callout>
        ) : null}
        {scanErrors.length > 0 ? (
          <Callout tone="warning" title={`Couldn’t check ${plural(scanErrors.length, 'repository', 'repositories')}`}>
            Shared automations there may be missing. For example, {scanErrors[0]?.repo.full_name}: {scanErrors[0]?.error}
          </Callout>
        ) : null}

        {items.length > 0 ? (
          <div className={styles.inventory}>
            <div className={styles.inventoryToolbar}>
              <div className={styles.inventorySearch}>
                <SearchInput
                  icon={<SearchIcon size={16} />}
                  type="search"
                  name="automation-search"
                  value={view.query}
                  placeholder="Filter by automation or repository"
                  aria-label="Filter automations by name or repository"
                  onChange={(event) => onViewChange({ ...view, query: event.target.value, page: 1 })}
                />
                <PropertyFilter
                  definitions={definitions}
                  repos={itemRepos}
                  filter={propertyFilter}
                  onChange={(property) => onViewChange({ ...view, property, page: 1 })}
                />
              </div>
              <Segmented<InventoryView['filter']>
                label="Show automations"
                value={view.filter}
                options={[
                  { value: 'all', label: 'All', count: items.length },
                  { value: 'shared', label: 'Shared', count: sharedCount },
                  { value: 'personal', label: 'Personal', count: items.length - sharedCount },
                  { value: 'selected', label: 'Selected', count: chosen.length },
                ]}
                onChange={(filter) => onViewChange({ ...view, filter, page: 1 })}
              />
            </div>

            <section className={styles.box} aria-label="Automations">
              <div className={cx(styles.boxHeader, chosen.length > 0 && styles.boxHeaderSelected)}>
                <PageCheckbox
                  checked={pageSelectable.length > 0 && pageSelected === pageSelectable.length}
                  indeterminate={pageSelected > 0 && pageSelected < pageSelectable.length}
                  disabled={pageSelectable.length === 0}
                  onChange={(on) => setSelection(pageSelectable, on)}
                />
                <span className={styles.boxHeaderText} aria-live="polite">
                  {chosen.length > 0
                    ? `${plural(chosen.length, 'automation')} selected`
                    : narrowed && view.filter !== 'selected'
                      ? `${visible.length.toLocaleString()} of ${plural(items.length, 'automation')} match${searchText ? ` “${searchText}”` : ''}${filling ? ' so far' : ''}`
                      : plural(visible.length, 'automation')}
                </span>
                <div className={styles.boxHeaderActions}>
                  {offerShowAll ? (
                    <Button size="sm" variant="ghost" onClick={() => onViewChange({ ...view, query: '', filter: 'all', property: NO_PROPERTY_FILTER, page: 1 })}>
                      Show all {items.length.toLocaleString()}
                    </Button>
                  ) : null}
                  {offerSelectAll ? (
                    <Button size="sm" variant="ghost" onClick={() => setSelection(visibleSelectable, true)}>
                      {narrowed
                        ? `Select ${visibleSelectable.length.toLocaleString()} matching`
                        : `Select all ${visibleSelectable.length.toLocaleString()}`}
                    </Button>
                  ) : null}
                  {chosen.length > 0 ? (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => onSelectedChange(new Set())}>
                        Clear
                      </Button>
                      <Button size="sm" variant="primary" icon={<PlayIcon size={16} />} onClick={() => onRun(chosen)}>
                        Run
                      </Button>
                      <Button size="sm" variant="danger" icon={<TrashIcon size={16} />} onClick={() => onDelete(chosen)}>
                        Delete
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>

              {visible.length === 0 ? (
                <p className={styles.boxEmpty}>
                  {view.filter === 'selected' && chosen.length === 0
                    ? 'Nothing is selected yet.'
                    : filling
                      ? 'None of the automations found so far match. More show up as the rest load.'
                      : 'No automations match these filters.'}
                </p>
              ) : (
                <ul className={styles.boxList}>
                  {pageItems.map((item) => {
                    const { automation, repo, blocked } = item;
                    const triggerCount = Object.keys(automation.triggers ?? {}).length;
                    const checked = isSelected(item);
                    const where = `${automation.name} in ${repo.full_name}`;
                    const run = blocked ? undefined : runFor(automation.id);
                    const live = isRunActive(run?.state);
                    return (
                      <li key={automation.id} className={cx(styles.boxRow, checked && styles.boxRowSelected)}>
                        <input
                          type="checkbox"
                          name="automation"
                          value={automation.id}
                          className={styles.rowCheck}
                          aria-label={`Select ${where}`}
                          checked={checked}
                          disabled={Boolean(blocked)}
                          onChange={(event) => setSelection([item], event.target.checked)}
                        />
                        <div className={styles.rowMain}>
                          <div className={styles.rowTitle}>
                            <button
                              type="button"
                              className={styles.rowName}
                              disabled={Boolean(blocked)}
                              onClick={() => onEdit(item)}
                            >
                              {automation.name}
                            </button>
                            <Badge>{automationType(automation) === 'shared' ? 'Shared' : 'Personal'}</Badge>
                            {automation.enabled === false ? <Badge>Turned off</Badge> : <Badge tone="success">Enabled</Badge>}
                            {run && live ? (
                              <Badge tone={runStateTone(run.state)} icon={<span className={styles.liveDot} aria-hidden="true" />}>
                                {runStateLabel(run.state)}
                              </Badge>
                            ) : null}
                          </div>
                          <p className={styles.rowMeta}>
                            <span className={styles.rowRepo}>{repo.full_name}</span>
                            {` · ${triggerCount === 0 ? 'No triggers' : plural(triggerCount, 'trigger')} · ${modelName(automation.model)}`}
                            {automation.updated_at ? ` · updated ${relativeTime(automation.updated_at)}` : ''}
                            {run && !live ? ` · last run ${runStateLabel(run.state).toLowerCase()} ${relativeTime(run.created_at)}` : ''}
                          </p>
                          {blocked ? <p className={styles.rowMeta}>Can’t be changed here: {blocked}</p> : null}
                        </div>
                        <div className={styles.rowActions}>
                          {run ? (
                            <Button
                              size="sm"
                              icon={<EyeIcon size={16} />}
                              aria-label={`View the ${live ? 'current' : 'latest'} run of ${where}`}
                              onClick={() => onViewRun(item, run.id)}
                            >
                              View run
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            icon={<PencilIcon size={16} />}
                            disabled={Boolean(blocked)}
                            aria-label={`Edit ${where}`}
                            onClick={() => onEdit(item)}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            icon={<PlayIcon size={16} />}
                            disabled={Boolean(blocked)}
                            aria-label={`Run ${where}`}
                            onClick={() => onRun([item])}
                          >
                            Run
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            icon={<TrashIcon size={16} />}
                            disabled={Boolean(blocked)}
                            aria-label={`Delete ${where}`}
                            onClick={() => onDelete([item])}
                          >
                            Delete
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {visible.length > PAGE_SIZE ? (
                <Pagination
                  page={currentPage}
                  pageCount={pageCount}
                  total={visible.length}
                  pageSize={PAGE_SIZE}
                  noun="automations"
                  onChange={(page) => onViewChange({ ...view, page })}
                />
              ) : null}
            </section>
          </div>
        ) : null}

        {(loadingYours || scanning) && items.length === 0 ? (
          <div className={styles.planProgress} aria-busy="true" aria-label="Loading automations">
            <Skeleton width="50%" />
            <Skeleton width="80%" />
            <Skeleton width="65%" />
          </div>
        ) : null}
        {check.state.status === 'ready' && items.length === 0 ? (
          <div className={styles.box}>
            <EmptyState
              icon={<AgentIcon size={24} />}
              title={check.state.mode === 'full' ? `No automations in ${org}` : `You haven’t created automations in ${org}`}
            >
              {check.state.mode === 'full'
                ? 'GitHub returned no agent automations you can see in any of these repositories.'
                : 'GitHub returned none of yours here. Check every repository to find shared automations other people created, or create one.'}
            </EmptyState>
          </div>
        ) : null}
      </div>
    </>
  );
}
