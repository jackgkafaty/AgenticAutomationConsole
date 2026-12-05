import { SearchIcon, SyncIcon } from '@primer/octicons-react';
import type { ReactNode } from 'react';
import { RepoCheckStatus } from '../components/run/RepoCheckStatus';
import { Button } from '../components/ui/Button';
import { Badge, Callout, EmptyState, Skeleton } from '../components/ui/Feedback';
import { SearchInput, Segmented } from '../components/ui/Form';
import { Pagination, Panel } from '../components/ui/Layout';
import { cx, plural, relativeTime } from '../lib/format';
import { automationType, filterInventory, type InventoryView, type ListedAutomation } from '../lib/inventory';
import type { AutomationInventory } from '../state/useAutomationInventory';
import styles from './pages.module.scss';

const PAGE_SIZE = 50;

/** The organization's automations as one list to pick from: one at a time to edit, or any number to delete. */
export function AutomationInventoryPanel({
  inventory,
  items,
  view,
  onViewChange,
  mode,
  selected,
  onSelectedChange,
  blockedLabel,
  modelName,
  emptyIcon,
  children,
}: {
  inventory: AutomationInventory;
  /** The inventory's automations as this page knows them, for example with saved edits applied. */
  items: readonly ListedAutomation[];
  view: InventoryView;
  onViewChange: (view: InventoryView) => void;
  mode: 'single' | 'multiple';
  /** Selected automation IDs. */
  selected: ReadonlySet<string>;
  onSelectedChange: (next: Set<string>) => void;
  /** Precedes the reason an automation's repository rules it out, such as "Can’t be edited". */
  blockedLabel: string;
  modelName: (id?: string | null) => string;
  emptyIcon: ReactNode;
  children?: ReactNode;
}) {
  const { org, check, scanErrors } = inventory;
  const scanning = check.state.status === 'full';
  const multiple = mode === 'multiple';
  const isSelected = (item: ListedAutomation) => !item.blocked && selected.has(item.automation.id);

  const sharedCount = items.filter((item) => automationType(item.automation) === 'shared').length;
  const selectedCount = items.filter(isSelected).length;
  const visible =
    view.filter === 'selected'
      ? filterInventory(items, view.query, 'all').filter(isSelected)
      : filterInventory(items, view.query, view.filter);
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(view.page, pageCount);
  const pageItems = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const selectable = visible.filter((item) => !item.blocked);
  const narrowed = view.query.trim() !== '' || view.filter !== 'all';

  const toggle = (id: string, on: boolean) => {
    if (!multiple) {
      onSelectedChange(new Set(on ? [id] : []));
      return;
    }
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    onSelectedChange(next);
  };

  const selectShown = () => {
    const next = new Set(selected);
    for (const item of selectable) next.add(item.automation.id);
    onSelectedChange(next);
  };

  return (
    <Panel
      title={`Automations in ${org}`}
      description="Agent automations that GitHub’s automation API returns for this organization. Repositories without one don’t appear."
      actions={
        <Button
          size="sm"
          icon={<SyncIcon size={16} />}
          disabled={check.state.status === 'quick' || scanning}
          onClick={inventory.refresh}
        >
          Refresh
        </Button>
      }
    >
      <RepoCheckStatus
        state={check.state}
        total={inventory.eligibleCount}
        quickTitle={`Showing ${plural(items.length, 'automation')} you created`}
        quickNote="GitHub lists your own automations in one request. Shared automations other people created only show up when each repository is checked."
        quickLoading="Loading your agent automations…"
        fullLabel={inventory.reposLoading ? 'Loading repositories…' : 'Check every repository'}
        fullDisabled={inventory.reposLoading}
        errorTitle="Couldn’t load your automations"
        offerFullCheckOnError
        onFullCheck={inventory.checkEveryRepository}
        onStop={inventory.stopFull}
        onRetry={inventory.refresh}
      />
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
                ...(multiple ? [{ value: 'selected' as const, label: 'Selected', count: selectedCount }] : []),
              ]}
              onChange={(filter) => onViewChange({ ...view, filter, page: 1 })}
            />
          </div>
          {multiple ? (
            <div className={styles.selectionBar}>
              <span aria-live="polite">{plural(selectedCount, 'automation')} selected</span>
              {view.filter !== 'selected' && selectable.length > 0 ? (
                <Button size="sm" variant="secondary" disabled={selectable.every(isSelected)} onClick={selectShown}>
                  {narrowed ? `Select ${selectable.length.toLocaleString()} matching` : `Select all ${selectable.length.toLocaleString()}`}
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" disabled={selectedCount === 0} onClick={() => onSelectedChange(new Set())}>
                Clear
              </Button>
            </div>
          ) : null}
          {visible.length === 0 ? (
            <p className={styles.muted}>
              {view.filter === 'selected' && selectedCount === 0 ? 'Nothing is selected yet.' : 'No automations match these filters.'}
            </p>
          ) : (
            <ul className={styles.listOptions} aria-label="Automations">
              {pageItems.map((item) => {
                const { automation, repo, blocked } = item;
                const triggerCount = Object.keys(automation.triggers ?? {}).length;
                const checked = isSelected(item);
                return (
                  <li key={automation.id}>
                    <label className={cx(styles.listOption, checked && styles.listOptionSelected, blocked && styles.listOptionDisabled)}>
                      <input
                        type={multiple ? 'checkbox' : 'radio'}
                        name={multiple ? undefined : 'automation'}
                        checked={checked}
                        disabled={Boolean(blocked)}
                        onChange={(event) => toggle(automation.id, event.target.checked)}
                      />
                      <span>
                        <span className={styles.listOptionTitle}>
                          {automation.name}
                          <Badge>{automationType(automation) === 'shared' ? 'Shared' : 'Personal'}</Badge>
                          {automation.enabled === false ? <Badge>Turned off</Badge> : <Badge tone="success">Enabled</Badge>}
                        </span>
                        <span className={styles.listOptionMeta}>
                          <span className={styles.listOptionRepo}>{repo.full_name}</span>
                          {` · ${triggerCount === 0 ? 'No triggers' : plural(triggerCount, 'trigger')} · ${modelName(automation.model)}`}
                          {automation.updated_at ? ` · updated ${relativeTime(automation.updated_at)}` : ''}
                        </span>
                        {blocked ? (
                          <span className={styles.listOptionMeta}>
                            {blockedLabel}: {blocked}
                          </span>
                        ) : null}
                      </span>
                    </label>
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
        </div>
      ) : null}

      {check.state.status === 'quick' || (scanning && items.length === 0) ? (
        <div className={styles.planProgress} aria-busy="true" aria-label="Loading automations">
          <Skeleton width="50%" />
          <Skeleton width="80%" />
          <Skeleton width="65%" />
        </div>
      ) : null}
      {check.state.status === 'ready' && items.length === 0 ? (
        <EmptyState
          icon={emptyIcon}
          title={check.state.mode === 'full' ? `No automations in ${org}` : `You haven’t created automations in ${org}`}
        >
          {check.state.mode === 'full'
            ? 'GitHub returned no agent automations you can see in any of these repositories.'
            : 'GitHub returned none of yours here. Check every repository to find shared automations other people created.'}
        </EmptyState>
      ) : null}
      {children}
    </Panel>
  );
}
