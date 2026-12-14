import {
  AgentIcon,
  GearIcon,
  HomeIcon,
  ListUnorderedIcon,
  PencilIcon,
  RepoIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
  SyncIcon,
  TagIcon,
} from '@primer/octicons-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Button } from '../components/ui/Button';
import { Callout, Spinner } from '../components/ui/Feedback';
import { cx } from '../lib/format';
import { INITIAL_INVENTORY_VIEW, type InventoryView, type ListedAutomation } from '../lib/inventory';
import { useSession } from '../state/session';
import type { Theme } from '../state/theme';
import { useAutomationInventory } from '../state/useAutomationInventory';
import { AppHeader } from './AppHeader';
import { AutomationsPage } from './AutomationsPage';
import { CreateFlow } from './create/CreateFlow';
import { DeleteFlow } from './delete/DeleteFlow';
import { EditFlow } from './edit/EditFlow';
import { OverviewPage } from './OverviewPage';
import { RepositoriesPage } from './RepositoriesPage';
import { RunFlow } from './run/RunFlow';
import { RunPage } from './runs/RunPage';
import { ScanStatus } from './ScanStatus';
import pageStyles from './pages.module.scss';
import styles from './shell.module.scss';

// Customizations load when first opened, so they don't add to what every sign-in downloads.
const CustomPropertiesPage = lazy(() =>
  import('./customizations/CustomPropertiesPage').then((module) => ({ default: module.CustomPropertiesPage })),
);
const PropertyEditor = lazy(() => import('./customizations/PropertyEditor').then((module) => ({ default: module.PropertyEditor })));
const SetValuesPage = lazy(() => import('./customizations/SetValuesPage').then((module) => ({ default: module.SetValuesPage })));

function PageLoading() {
  return (
    <p className={pageStyles.infoText} role="status">
      <Spinner size="sm" /> Loading…
    </p>
  );
}

/** Pages an install shortcut, the tabs, or the sidebar can open directly. */
export type Destination = 'overview' | 'automations' | 'create' | 'repositories' | 'customizations';

type Route =
  | { page: 'overview' }
  | { page: 'automations' }
  | { page: 'create' }
  | { page: 'repositories' }
  | { page: 'customizations' }
  /** Creates a property when `name` is null, or edits the named one. */
  | { page: 'property-edit'; name: string | null }
  /** Sets values on repositories; `focus` lists that property first. */
  | { page: 'property-values'; focus?: string }
  | { page: 'edit'; item: ListedAutomation }
  | { page: 'run'; items: ListedAutomation[] }
  | { page: 'runs'; item: ListedAutomation; taskId?: string }
  | { page: 'delete'; items: ListedAutomation[] };

const BUSY_HINT = 'Finish or stop the current run first';
const SIDEBAR_KEY = 'aac-sidebar';

function savedCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

function Counter({ children }: { children: ReactNode }) {
  return <span className={styles.counter}>{children}</span>;
}

/** The signed-in console: GitHub's header and tabs, the current area's sidebar, and the current page. */
export function Workspace({
  theme,
  onToggleTheme,
  busy,
  start,
  onSwitchOrganization,
  onSignOut,
}: {
  theme: Theme;
  onToggleTheme: () => void;
  busy: boolean;
  start: Destination;
  onSwitchOrganization: () => void;
  onSignOut: () => void;
}) {
  const { session, repos, reloadRepos, properties } = useSession();
  const [route, setRoute] = useState<Route>(() => ({ page: start }));
  // The list's filters and selection survive a trip to edit, run, or delete and back.
  const [view, setView] = useState<InventoryView>(INITIAL_INVENTORY_VIEW);
  // While your automations load, repositories matching the list's search are checked first.
  const inventory = useAutomationInventory(view.query);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  const area: Destination =
    route.page === 'overview'
      ? 'overview'
      : route.page === 'customizations' || route.page === 'property-edit' || route.page === 'property-values'
        ? 'customizations'
        : 'automations';
  const withSidebar = area === 'automations' || area === 'customizations';
  // Creating, editing, running, and deleting all start from the list, so it stays the current sidebar item.
  const onList = area === 'automations' && route.page !== 'repositories';
  const missingRepoScope = session.oauthScopes !== null && session.tokenKind === 'classic' && !session.oauthScopes.includes('repo');

  const go = (next: Route) => {
    if (busy) return;
    setRoute(next);
    window.scrollTo({ top: 0 });
  };
  const toList = () => go({ page: 'automations' });
  const toProperties = () => go({ page: 'customizations' });
  const viewRun = (item: ListedAutomation, taskId?: string) => go({ page: 'runs', item, taskId });

  const toggleSidebar = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded');
    } catch {
      // Storage can be unavailable; the choice then lasts until the page closes.
    }
  };

  const tab = (target: Destination, label: string, icon: ReactNode, count?: number) => (
    <button
      type="button"
      className={styles.underlineItem}
      aria-current={area === target ? 'page' : undefined}
      disabled={busy}
      title={busy ? BUSY_HINT : undefined}
      onClick={() => go({ page: target })}
    >
      {icon}
      {label}
      {count ? <Counter>{count.toLocaleString()}</Counter> : null}
    </button>
  );

  const navItem = (label: string, icon: ReactNode, current: boolean, onClick: () => void, count?: number) => (
    <li>
      <button
        type="button"
        className={styles.navItem}
        aria-current={current ? 'page' : undefined}
        aria-label={collapsed ? label : undefined}
        title={busy ? BUSY_HINT : collapsed ? label : undefined}
        disabled={busy}
        onClick={onClick}
      >
        {icon}
        <span className={styles.navLabel}>{label}</span>
        {count && !collapsed ? <Counter>{count.toLocaleString()}</Counter> : null}
      </button>
    </li>
  );

  return (
    <>
      <AppHeader
        theme={theme}
        onToggleTheme={onToggleTheme}
        session={session}
        busy={busy}
        onHome={() => go({ page: 'overview' })}
        onSwitchOrganization={onSwitchOrganization}
        onSignOut={onSignOut}
        nav={
          <div className={styles.tabRow}>
            <nav className={styles.underlineNav} aria-label="Console">
              {tab('overview', 'Overview', <HomeIcon size={16} />)}
              {tab('automations', 'Agent Automation', <AgentIcon size={16} />, inventory.items.length)}
              {tab('customizations', 'Customizations', <GearIcon size={16} />)}
            </nav>
            <ScanStatus inventory={inventory} />
          </div>
        }
      />

      <div
        className={cx(
          styles.layout,
          withSidebar && styles.layoutWithSidebar,
          withSidebar && collapsed && styles.layoutCollapsed,
        )}
      >
        {withSidebar ? (
          <nav
            className={cx(styles.sidebar, collapsed && styles.sidebarCollapsed)}
            aria-label={area === 'customizations' ? 'Customizations' : 'Agent Automation'}
          >
            {area === 'customizations' ? (
              <ul className={styles.navList}>
                {navItem(
                  'Custom properties',
                  <TagIcon size={16} />,
                  route.page !== 'property-values',
                  toProperties,
                  properties.schema.definitions.length,
                )}
                {navItem('Set values', <PencilIcon size={16} />, route.page === 'property-values', () => go({ page: 'property-values' }))}
              </ul>
            ) : (
              <ul className={styles.navList}>
                {navItem('View automations', <ListUnorderedIcon size={16} />, onList, toList, inventory.items.length)}
                {navItem(
                  'Repositories',
                  <RepoIcon size={16} />,
                  route.page === 'repositories',
                  () => go({ page: 'repositories' }),
                  repos.repos.length,
                )}
              </ul>
            )}
            <div className={styles.sidebarFooter}>
              <button
                type="button"
                className={styles.navItem}
                aria-expanded={!collapsed}
                title={collapsed ? 'Expand sidebar' : undefined}
                onClick={toggleSidebar}
              >
                {collapsed ? <SidebarExpandIcon size={16} /> : <SidebarCollapseIcon size={16} />}
                <span className={styles.navLabel}>{collapsed ? 'Expand sidebar' : 'Collapse sidebar'}</span>
              </button>
            </div>
          </nav>
        ) : null}

        <main id="main" className={styles.content} tabIndex={-1}>
          {missingRepoScope ? (
            <Callout tone="warning" title="This token is missing the repo scope">
              Classic tokens need the <code>repo</code> scope for automation requests. Sign out and connect with an updated
              token.
            </Callout>
          ) : null}
          {repos.status === 'error' && area !== 'overview' ? (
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

          <ErrorBoundary
            key={route.page}
            onReset={() => setRoute(area === 'customizations' ? { page: 'customizations' } : { page: 'automations' })}
          >
            {route.page === 'overview' ? (
              <OverviewPage inventory={inventory} onView={toList} onCreate={() => go({ page: 'create' })} />
            ) : null}
            {route.page === 'automations' ? (
              <AutomationsPage
                inventory={inventory}
                view={view}
                onViewChange={setView}
                selected={selected}
                onSelectedChange={setSelected}
                onCreate={() => go({ page: 'create' })}
                onEdit={(item) => go({ page: 'edit', item })}
                onRun={(items) => go({ page: 'run', items })}
                onViewRun={viewRun}
                onDelete={(items) => go({ page: 'delete', items })}
              />
            ) : null}
            {route.page === 'create' ? (
              <CreateFlow
                known={inventory.loaded ? inventory.items : null}
                onExit={(found) => {
                  inventory.addFound(found);
                  toList();
                }}
              />
            ) : null}
            {route.page === 'edit' ? <EditFlow item={route.item} onExit={toList} onSaved={inventory.applyUpdate} /> : null}
            {route.page === 'run' ? <RunFlow items={route.items} onExit={toList} onViewRun={viewRun} /> : null}
            {route.page === 'runs' ? (
              <RunPage key={route.item.automation.id} item={route.item} taskId={route.taskId} onExit={toList} />
            ) : null}
            {route.page === 'delete' ? (
              <DeleteFlow
                items={route.items}
                onExit={(gone) => {
                  inventory.markDeleted(gone);
                  setSelected((previous) => new Set([...previous].filter((id) => !gone.includes(id))));
                  toList();
                }}
              />
            ) : null}
            {route.page === 'repositories' ? <RepositoriesPage /> : null}
            <Suspense fallback={<PageLoading />}>
              {route.page === 'customizations' ? (
                <CustomPropertiesPage
                  onCreate={() => go({ page: 'property-edit', name: null })}
                  onEdit={(name) => go({ page: 'property-edit', name })}
                  onSetValues={(focus) => go({ page: 'property-values', focus })}
                />
              ) : null}
              {route.page === 'property-edit' ? (
                <PropertyEditor
                  name={route.name}
                  onExit={toProperties}
                  onSetValues={(focus) => go({ page: 'property-values', focus })}
                />
              ) : null}
              {route.page === 'property-values' ? <SetValuesPage key={route.focus ?? ''} focus={route.focus} /> : null}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </>
  );
}
