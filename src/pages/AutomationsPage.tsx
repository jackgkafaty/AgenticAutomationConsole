import { AgentIcon, EyeIcon, PencilIcon, PlayIcon, PlusIcon, SearchIcon, SyncIcon, TrashIcon } from '@primer/octicons-react';
import { useEffect, useRef, useState } from 'react';
import { RepoCheckStatus } from '../components/run/RepoCheckStatus';
import { Button } from '../components/ui/Button';
import { Badge, Callout, EmptyState, Skeleton } from '../components/ui/Feedback';
import { SearchInput, Segmented } from '../components/ui/Form';
import { PageHeader, Pagination } from '../components/ui/Layout';
import { cx, formatDuration, plural, relativeTime } from '../lib/format';
import { automationType, filterInventory, type InventoryView, type ListedAutomation } from '../lib/inventory';
import { CLOUD_AGENT_MODELS, findModel } from '../lib/models';
import { isRunActive, runStateLabel, runStateTone } from '../lib/runState';
import { useSession } from '../state/session';
import type { AutomationInventory } from '../state/useAutomationInventory';
import { useLatestRuns } from '../state/useLatestRuns';
import { useNow } from '../state/useNow';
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
  const { session } = useSession();
  const { org, check, items, scanErrors } = inventory;
  const [runsKey, setRunsKey] = useState(0);
  const scanning = check.state.status === 'full';
  const loadingYours = check.state.status === 'quick';
  const { loading, direct } = inventory;
  const now = useNow(loading !== null || (direct !== null && !direct.finished));
  const waited = loading ? formatDuration(now - loading.since) : '';
  const checkedDirectly = direct
    ? `${direct.checked.toLocaleString()} of ${plural(direct.total, 'repository', 'repositories')} checked directly`
    : '';
  // What's happening while GitHub's list of yours loads: how long it's taken, and what has shown up meanwhile.
  const loadingLine = !loading
    ? undefined
    : direct?.finished
      ? `Every repository checked directly: ${plural(items.length, 'automation')} of yours (${waited}). GitHub’s list, still loading, can add ones in repositories that can’t be changed.`
      : loading.pages === 0
        ? direct
          ? `Asking GitHub for your automations (${waited}). Meanwhile, ${plural(items.length, 'automation')} of yours found so far, ${checkedDirectly}.`
          : `Asking GitHub for your automations (${waited}). With thousands, GitHub takes about 2 minutes to send the first ones.`
        : `Loading your automations: ${items.length.toLocaleString()} so far (${waited}). GitHub sends them in batches, about every 2 minutes with thousands${direct ? `; ${checkedDirectly}` : ''}.`;
  const isSelected = (item: ListedAutomation) => !item.blocked && selected.has(item.automation.id);

  const sharedCount = items.filter((item) => automationType(item.automation) === 'shared').length;
  const chosen = items.filter(isSelected);
  const visible =
    view.filter === 'selected'
      ? filterInventory(items, view.query, 'all').filter(isSelected)
      : filterInventory(items, view.query, view.filter);
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(view.page, pageCount);
  const pageItems = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const runFor = useLatestRuns(
    session.client,
    pageItems.filter((item) => !item.blocked),
    runsKey,
  );
  const pageSelectable = pageItems.filter((item) => !item.blocked);
  const pageSelected = pageSelectable.filter(isSelected).length;
  const visibleSelectable = visible.filter((item) => !item.blocked);
  const narrowed = view.query.trim() !== '' || view.filter !== 'all';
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
        description={`Agent automations GitHub’s automation API returns for ${org}. Edit, run, or delete them here.`}
        aside={
          <div className={styles.headerActions}>
            <Button
              icon={<SyncIcon size={16} />}
              disabled={check.state.status === 'quick' || scanning}
              onClick={() => {
                inventory.refresh();
                setRunsKey((value) => value + 1);
              }}
            >
              Refresh
            </Button>
            <Button variant="primary" icon={<PlusIcon size={16} />} onClick={onCreate}>
              New automation
            </Button>
          </div>
        }
      />

      <div className={styles.stack}>
        {check.state.status === 'error' && direct ? (
          <Callout
            tone={direct.finished ? 'info' : 'warning'}
            live
            title={direct.finished ? 'Listed by checking each repository' : 'Checking each repository instead'}
            action={
              <Button size="sm" icon={<SyncIcon size={16} />} onClick={inventory.refresh}>
                Try again
              </Button>
            }
          >
            GitHub’s list of your automations stopped: {check.state.message}{' '}
            {direct.finished
              ? `So every repository was checked directly instead: ${plural(items.length, 'automation')} of yours.`
              : `So repositories are being checked directly instead: ${plural(items.length, 'automation')} of yours so far, ${checkedDirectly}.`}
          </Callout>
        ) : (
          <RepoCheckStatus
            state={check.state}
            total={inventory.eligibleCount}
            quickTitle={`Showing ${plural(items.length, 'automation')} you created`}
            quickNote="GitHub lists the automations you created. Shared automations other people created only show up when each repository is checked."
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
        {scanErrors.length > 0 ? (
          <Callout tone="warning" title={`Couldn’t check ${plural(scanErrors.length, 'repository', 'repositories')}`}>
            Shared automations there may be missing. For example, {scanErrors[0]?.repo.full_name}: {scanErrors[0]?.error}
          </Callout>
        ) : null}

        {items.length > 0 ? (
          <div className={styles.inventory}>
            <div className={styles.inventoryToolbar}>
              <SearchInput
                icon={<SearchIcon size={16} />}
                type="search"
                name="automation-search"
                value={view.query}
                placeholder="Filter by automation or repository"
                aria-label="Filter automations by name or repository"
                onChange={(event) => onViewChange({ ...view, query: event.target.value, page: 1 })}
              />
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
                  {chosen.length > 0 ? `${plural(chosen.length, 'automation')} selected` : plural(visible.length, 'automation')}
                </span>
                <div className={styles.boxHeaderActions}>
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
                      <Button size="sm" icon={<PlayIcon size={16} />} onClick={() => onRun(chosen)}>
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
                  {view.filter === 'selected' && chosen.length === 0 ? 'Nothing is selected yet.' : 'No automations match these filters.'}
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
