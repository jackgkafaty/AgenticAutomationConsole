import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, PencilIcon, SearchIcon, SyncIcon } from '@primer/octicons-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { describeError } from '../../api/errors';
import { getAutomation, updateAutomation } from '../../api/github';
import type { Automation } from '../../api/types';
import { AutomationForm } from '../../components/automation/AutomationForm';
import { useModelCatalog, useRepoCapabilities } from '../../components/automation/hooks';
import { RepoCheckStatus } from '../../components/run/RepoCheckStatus';
import { Button } from '../../components/ui/Button';
import { Badge, Callout, EmptyState, Skeleton } from '../../components/ui/Feedback';
import { SearchInput, Segmented } from '../../components/ui/Form';
import { ActionBar, CodeBlock, Disclosure, PageHeader, Pagination, Panel, Stepper } from '../../components/ui/Layout';
import {
  type AutomationDraft,
  buildUpdatePayload,
  describeChanges,
  draftFromAutomation,
  validateDraft,
} from '../../lib/draft';
import { repoEligibility } from '../../lib/eligibility';
import { cx, plural, relativeTime } from '../../lib/format';
import { findModel } from '../../lib/models';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import { useRepoCheck } from '../../state/useRepoCheck';
import styles from '../pages.module.scss';
import {
  automationType,
  filterInventory,
  flattenInventory,
  type InventoryFilter,
  type InventoryItem,
  type InventoryRow,
  quickInventory,
  repoKey,
  scanRepository,
} from '../../lib/inventory';

const STEPS = ['Automation', 'Edit', 'Review'];
const PAGE_SIZE = 50;

interface ListedAutomation extends InventoryItem {
  /** Why the automation can't be edited, when its repository rules that out. */
  blocked?: string;
}

type SaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'saved'; automation: Automation }
  | { status: 'error'; message: string };

export function EditFlow({ onExit }: { onExit: () => void }) {
  const { session, repos, setBusy } = useSession();
  const { client } = session;
  const org = session.org.login;
  const [step, setStep] = useState(0);
  const check = useRepoCheck<InventoryRow>();
  const { runQuick, runFull, stopFull } = check;
  // Your automations stay listed while every repository is checked, including ones in repositories the check skips.
  const [quickRows, setQuickRows] = useState<InventoryRow[]>([]);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<InventoryFilter>('all');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [updates, setUpdates] = useState<ReadonlyMap<string, Automation>>(() => new Map());
  const [editing, setEditing] = useState<ListedAutomation | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string>();
  const [original, setOriginal] = useState<AutomationDraft | null>(null);
  const [draft, setDraft] = useState<AutomationDraft | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [save, setSave] = useState<SaveState>({ status: 'idle' });

  const knownRepos = useMemo(() => new Map(repos.repos.map((repo) => [repoKey(repo.full_name), repo])), [repos.repos]);
  const eligibleRepos = useMemo(() => repos.repos.filter((repo) => repoEligibility(repo).eligible), [repos.repos]);
  const reposLoading = repos.status === 'loading';
  const repo = editing?.repo;
  const capabilities = useRepoCapabilities(client, step >= 1 && repo ? repo.full_name : null);
  const models = useModelCatalog(client, org);
  const validation = useMemo(
    () =>
      draft
        ? validateDraft(draft, { triggerDefinitions: capabilities.triggers, models: models.options, requireKnownTriggers: false })
        : null,
    [draft, capabilities.triggers, models.options],
  );

  useEffect(() => {
    setBusy(save.status === 'saving');
  }, [save.status, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  // The list comes straight from GitHub's agent automation API, so only automations that exist are ever shown.
  const loadInventory = useCallback(() => {
    void runQuick((signal) => quickInventory(client, org, { signal }));
  }, [client, org, runQuick]);

  useEffect(() => {
    loadInventory();
  }, [loadInventory]);

  const refresh = () => {
    setQuickRows([]);
    loadInventory();
  };

  const checkEveryRepository = () => {
    const quick = check.state.status === 'ready' && check.state.mode === 'quick' ? check.rows : null;
    setQuickRows(quick ?? []);
    void runFull(eligibleRepos, (target, call) => scanRepository(client, target, call), quick);
  };

  const scanning = check.state.status === 'full';
  const items = useMemo<ListedAutomation[]>(() => {
    const live = check.state.status === 'ready' || check.state.status === 'full' ? check.state.rows : [];
    return flattenInventory(live, quickRows).map((item) => {
      const known = knownRepos.get(repoKey(item.repo.full_name));
      const update = updates.get(item.automation.id);
      const eligibility = known ? repoEligibility(known) : { eligible: true, reason: undefined };
      return {
        automation: update ? { ...item.automation, ...update } : item.automation,
        repo: known ?? item.repo,
        blocked: eligibility.eligible ? undefined : eligibility.reason,
      };
    });
  }, [check.state, quickRows, knownRepos, updates]);
  const scanErrors = check.state.status === 'ready' && check.state.mode === 'full' ? check.state.rows.filter((row) => row.error) : [];

  const sharedCount = items.filter((item) => automationType(item.automation) === 'shared').length;
  const visible = filterInventory(items, query, typeFilter);
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const selected = items.find((item) => item.automation.id === selectedId);
  const modelName = (id?: string | null) => (id ? (findModel(models.options, id)?.name ?? id) : 'Auto model');

  const openAutomation = async () => {
    if (!selected || selected.blocked) return;
    setLoadingDetails(true);
    setDetailsError(undefined);
    try {
      const automation = await getAutomation(client, selected.repo.owner.login, selected.repo.name, selected.automation.id);
      const loaded = draftFromAutomation(automation);
      setEditing(selected);
      setOriginal(loaded);
      setDraft(loaded);
      setShowErrors(false);
      setSave({ status: 'idle' });
      setStep(1);
    } catch (error) {
      setDetailsError(describeError(error, 'automations'));
    } finally {
      setLoadingDetails(false);
    }
  };

  const triggerTitle = (id: string) => capabilities.triggers?.find((trigger) => trigger.id === id)?.title ?? humanize(id);
  const changes = original && draft ? describeChanges(original, draft, { triggerTitle, models: models.options }) : [];
  const payload = original && draft ? buildUpdatePayload(original, draft) : {};

  const saveChanges = async () => {
    if (!editing || changes.length === 0) return;
    const { automation, repo: target } = editing;
    setSave({ status: 'saving' });
    try {
      const updated = await updateAutomation(client, target.owner.login, target.name, automation.id, payload);
      setUpdates((previous) => new Map(previous).set(automation.id, updated));
      setSave({ status: 'saved', automation: updated });
    } catch (error) {
      setSave({ status: 'error', message: describeError(error, 'automations') });
    }
  };

  const editAnother = () => {
    setSave({ status: 'idle' });
    setOriginal(null);
    setDraft(null);
    setEditing(null);
    setStep(0);
  };

  return (
    <>
      <PageHeader
        title="Edit automation"
        description="Change one automation in one repository. Only the fields you change are sent."
        onBack={onExit}
        backDisabled={save.status === 'saving'}
      >
        <Stepper steps={STEPS} current={step} />
      </PageHeader>

      {step === 0 ? (
        <>
          <Panel
            title={`Automations in ${org}`}
            description="Agent automations that GitHub’s automation API returns for this organization. Repositories without one don’t appear."
            actions={
              <Button size="sm" icon={<SyncIcon size={16} />} disabled={check.state.status === 'quick' || scanning} onClick={refresh}>
                Refresh
              </Button>
            }
          >
            <RepoCheckStatus
              state={check.state}
              total={eligibleRepos.length}
              quickTitle={`Showing ${plural(items.length, 'automation')} you created`}
              quickNote="GitHub lists your own automations in one request. Shared automations other people created only show up when each repository is checked."
              quickLoading="Loading your agent automations…"
              fullLabel={reposLoading ? 'Loading repositories…' : 'Check every repository'}
              fullDisabled={reposLoading}
              errorTitle="Couldn’t load your automations"
              offerFullCheckOnError
              onFullCheck={checkEveryRepository}
              onStop={stopFull}
              onRetry={refresh}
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
                    value={query}
                    placeholder="Filter by automation or repository"
                    aria-label="Filter automations by name or repository"
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setPage(1);
                    }}
                  />
                  <Segmented
                    label="Automation type"
                    value={typeFilter}
                    options={[
                      { value: 'all', label: 'All', count: items.length },
                      { value: 'shared', label: 'Shared', count: sharedCount },
                      { value: 'personal', label: 'Personal', count: items.length - sharedCount },
                    ]}
                    onChange={(next) => {
                      setTypeFilter(next);
                      setPage(1);
                    }}
                  />
                </div>
                {visible.length === 0 ? (
                  <p className={styles.muted}>No automations match these filters.</p>
                ) : (
                  <ul className={styles.listOptions} aria-label="Automations">
                    {pageItems.map(({ automation, repo: itemRepo, blocked }) => {
                      const triggerCount = Object.keys(automation.triggers ?? {}).length;
                      const checked = automation.id === selectedId;
                      return (
                        <li key={automation.id}>
                          <label className={cx(styles.listOption, checked && styles.listOptionSelected, blocked && styles.listOptionDisabled)}>
                            <input
                              type="radio"
                              name="automation"
                              checked={checked}
                              disabled={Boolean(blocked)}
                              onChange={() => setSelectedId(automation.id)}
                            />
                            <span>
                              <span className={styles.listOptionTitle}>
                                {automation.name}
                                <Badge>{automationType(automation) === 'shared' ? 'Shared' : 'Personal'}</Badge>
                                {automation.enabled === false ? <Badge>Turned off</Badge> : <Badge tone="success">Enabled</Badge>}
                              </span>
                              <span className={styles.listOptionMeta}>
                                <span className={styles.listOptionRepo}>{itemRepo.full_name}</span>
                                {` · ${triggerCount === 0 ? 'No triggers' : plural(triggerCount, 'trigger')} · ${modelName(automation.model)}`}
                                {automation.updated_at ? ` · updated ${relativeTime(automation.updated_at)}` : ''}
                              </span>
                              {blocked ? <span className={styles.listOptionMeta}>Can’t be edited: {blocked}</span> : null}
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
                    onChange={setPage}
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
                icon={<PencilIcon size={24} />}
                title={check.state.mode === 'full' ? `No automations in ${org}` : `You haven’t created automations in ${org}`}
              >
                {check.state.mode === 'full'
                  ? 'GitHub returned no agent automations you can see in any of these repositories.'
                  : 'GitHub returned none of yours here. Check every repository to find shared automations other people created.'}
              </EmptyState>
            ) : null}
            {detailsError ? (
              <Callout tone="danger" live title="Couldn’t open the automation">
                {detailsError}
              </Callout>
            ) : null}
          </Panel>
          <ActionBar info={selected ? `${selected.automation.name} · ${selected.repo.full_name}` : null}>
            <Button variant="ghost" onClick={onExit}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!selected || Boolean(selected.blocked)}
              loading={loadingDetails}
              onClick={() => void openAutomation()}
            >
              Edit
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 1 && draft && validation ? (
        <>
          <AutomationForm
            mode="edit"
            draft={draft}
            onChange={setDraft}
            validation={validation}
            showErrors={showErrors}
            capabilities={capabilities}
            models={models}
          />
          <ActionBar info={changes.length > 0 ? `${plural(changes.length, 'change')}` : 'No changes yet'}>
            <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} onClick={() => setStep(0)}>
              Back
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (validation.count > 0) {
                  setShowErrors(true);
                  return;
                }
                setStep(2);
              }}
            >
              Review changes
              <ArrowRightIcon size={16} />
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 2 && draft && editing ? (
        <>
          <div className={styles.stack}>
            <Panel
              title={`Changes to “${original?.name ?? draft.name}”`}
              description={`In ${editing.repo.full_name}. Only these fields are sent.`}
            >
              {changes.length === 0 ? (
                <Callout tone="info">There’s nothing to save. Go back to make a change.</Callout>
              ) : (
                <table className={styles.changeTable}>
                  <thead>
                    <tr>
                      <th scope="col">Field</th>
                      <th scope="col">Before</th>
                      <th scope="col">After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changes.map((change) => (
                      <tr key={change.field}>
                        <td>{change.field}</td>
                        <td>{change.before}</td>
                        <td>{change.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {changes.length > 0 ? (
                <Disclosure summary="API request">
                  <CodeBlock label="Update request">
                    {`PATCH /agents/repos/${editing.repo.full_name}/automations/${editing.automation.id}\nX-GitHub-Api-Version: 2026-03-10\n\n${JSON.stringify(payload, null, 2)}`}
                  </CodeBlock>
                </Disclosure>
              ) : null}
              {save.status === 'saved' ? (
                <Callout tone="success" live title="Saved" icon={<CheckIcon size={16} />}>
                  “{save.automation.name}” in {editing.repo.full_name} is updated.
                </Callout>
              ) : null}
              {save.status === 'error' ? (
                <Callout tone="danger" live title="Couldn’t save">
                  {save.message}
                </Callout>
              ) : null}
            </Panel>
          </div>
          <ActionBar>
            {save.status === 'saved' ? (
              <>
                <Button onClick={editAnother}>Edit another automation</Button>
                <Button variant="primary" onClick={onExit}>
                  Back to actions
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" icon={<ArrowLeftIcon size={16} />} disabled={save.status === 'saving'} onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button variant="primary" disabled={changes.length === 0} loading={save.status === 'saving'} onClick={() => void saveChanges()}>
                  Save changes
                </Button>
              </>
            )}
          </ActionBar>
        </>
      ) : null}
    </>
  );
}
