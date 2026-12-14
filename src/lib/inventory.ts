import { type GitHubClient, isAbortError } from '../api/client';
import { describeError, isAuthenticationError } from '../api/errors';
import { type CallOptions, listRepoAutomations, listUserAutomations } from '../api/github';
import type { Automation, AutomationType, Repository } from '../api/types';
import { NO_PROPERTY_FILTER, type PropertyFilterValue } from './customProperties';

/** The automations GitHub returned for one repository. */
export interface InventoryRow {
  repo: Repository;
  automations: Automation[];
  error?: string;
}

export interface InventoryItem {
  automation: Automation;
  repo: Repository;
}

/** An automation in the organization's list. */
export interface ListedAutomation extends InventoryItem {
  /** Why the automation's repository rules out changing it, when it does. */
  blocked?: string;
}

export type InventoryFilter = 'all' | AutomationType;

/**
 * What the automation list shows: a name or repository filter, a type or selection filter, a filter by a custom
 * property of each automation's repository, and a page.
 */
export interface InventoryView {
  query: string;
  filter: InventoryFilter | 'selected';
  /** Absent means no custom property filter. */
  property?: PropertyFilterValue;
  page: number;
}

export const INITIAL_INVENTORY_VIEW: InventoryView = { query: '', filter: 'all', property: NO_PROPERTY_FILTER, page: 1 };

type RepositoryReference = NonNullable<Automation['repository']>;

export const repoKey = (fullName: string) => fullName.toLowerCase();

function ownerLogin(reference: RepositoryReference): string {
  const owner: unknown = reference.owner;
  if (typeof owner === 'string') return owner;
  // Tolerates a REST-style owner object in case the preview API changes shape.
  if (owner && typeof owner === 'object' && 'login' in owner && typeof owner.login === 'string') return owner.login;
  return '';
}

/** A stand-in built from the automation's own repository reference; the page swaps in the organization's record. */
function repoFromReference(reference: RepositoryReference, owner: string): Repository {
  return {
    id: reference.id,
    name: reference.name,
    full_name: `${owner}/${reference.name}`,
    owner: { login: owner },
    private: true,
    html_url: `https://github.com/${owner}/${reference.name}`,
  };
}

/** Whether an automation from the user-wide list lives in one of the organization's repositories. */
export function inOrganization(automation: Automation, org: string): boolean {
  const reference = automation.repository;
  return reference !== undefined && ownerLogin(reference).toLowerCase() === org.toLowerCase();
}

/** Keeps this organization's automations from the user-wide list, grouped by repository. */
export function groupByRepository(automations: readonly Automation[], org: string): InventoryRow[] {
  const rows = new Map<string, InventoryRow>();
  for (const automation of automations) {
    const reference = automation.repository;
    if (!reference || !inOrganization(automation, org)) continue;
    const owner = ownerLogin(reference);
    const key = repoKey(`${owner}/${reference.name}`);
    const row = rows.get(key);
    if (row) row.automations.push(automation);
    else rows.set(key, { repo: repoFromReference(reference, owner), automations: [automation] });
  }
  return [...rows.values()];
}

/**
 * Every automation the user created, narrowed to this organization and grouped by repository. GitHub can take minutes
 * for thousands, so `onRows` gets the groups found so far, and how many pages have arrived, as each page does.
 */
export async function quickInventory(
  client: GitHubClient,
  org: string,
  options: CallOptions & { onRows?: (rows: InventoryRow[], pagesLoaded: number) => void } = {},
): Promise<InventoryRow[]> {
  const { onRows, ...call } = options;
  const found: Automation[] = [];
  const automations = await listUserAutomations(client, {
    ...call,
    onPage: (items, progress) => {
      found.push(...items);
      onRows?.(groupByRepository(found, org), progress.pagesLoaded);
    },
  });
  return groupByRepository(automations, org);
}

/** The automations in a repository's list that `userId` created, as a row, or null when there are none. */
export function createdBy(row: InventoryRow, userId: number): InventoryRow | null {
  const mine = row.automations.filter((automation) => automation.created_by?.id === userId);
  return mine.length > 0 ? { repo: row.repo, automations: mine } : null;
}

/** One repository's list: every shared automation, including other people's, plus the caller's personal ones. */
export async function scanRepository(client: GitHubClient, repo: Repository, options: CallOptions): Promise<InventoryRow> {
  try {
    return { repo, automations: await listRepoAutomations(client, repo.owner.login, repo.name, options) };
  } catch (error) {
    // A rejected token fails every repository the same way, so it ends the scan instead of repeating thousands of times.
    if (isAbortError(error) || isAuthenticationError(error)) throw error;
    return { repo, automations: [], error: describeError(error, 'automations') };
  }
}

/**
 * While every repository is checked again: what the check has found, then, for repositories it hasn't reached yet, what
 * was listed before.
 */
export function recheckingRows<Row extends { repo: { full_name: string } }>(checked: readonly Row[], before: readonly Row[]): Row[] {
  const done = new Set(checked.map((row) => repoKey(row.repo.full_name)));
  return [...checked, ...before.filter((row) => !done.has(repoKey(row.repo.full_name)))];
}

/** One entry per automation ID, in the order the groups are given, sorted by name and then repository. */
export function flattenInventory(...groups: readonly (readonly InventoryRow[])[]): InventoryItem[] {
  const items = new Map<string, InventoryItem>();
  for (const rows of groups) {
    for (const row of rows) {
      for (const automation of row.automations) {
        if (!items.has(automation.id)) items.set(automation.id, { automation, repo: row.repo });
      }
    }
  }
  return [...items.values()].sort(
    (a, b) => a.automation.name.localeCompare(b.automation.name) || a.repo.full_name.localeCompare(b.repo.full_name),
  );
}

export function automationType(automation: Automation): AutomationType {
  return automation.type ?? 'personal';
}

export function filterInventory<Item extends InventoryItem>(items: readonly Item[], query: string, type: InventoryFilter): Item[] {
  const needle = query.trim().toLowerCase();
  return items.filter(
    (item) =>
      (type === 'all' || automationType(item.automation) === type) &&
      (!needle ||
        item.automation.name.toLowerCase().includes(needle) ||
        item.repo.full_name.toLowerCase().includes(needle)),
  );
}

/** Selected automations that share a name and type, such as one automation deployed to many repositories. */
export interface ReviewGroup {
  key: string;
  name: string;
  type: AutomationType;
  count: number;
  /** Repository full names, sorted. */
  repositories: string[];
}

/** Groups the selection by name and type so the review shows what's going in a few lines, even for hundreds. */
export function groupForReview(items: readonly InventoryItem[]): ReviewGroup[] {
  const groups = new Map<string, { name: string; type: AutomationType; count: number; repositories: Set<string> }>();
  for (const { automation, repo } of items) {
    const type = automationType(automation);
    const key = `${type}:${automation.name}`;
    const group = groups.get(key) ?? { name: automation.name, type, count: 0, repositories: new Set<string>() };
    group.count += 1;
    group.repositories.add(repo.full_name);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({ key, ...group, repositories: [...group.repositories].sort((a, b) => a.localeCompare(b)) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type));
}
