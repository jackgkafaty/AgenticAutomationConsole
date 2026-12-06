import { type GitHubClient, type QueryValue, UnexpectedResponseError } from './client';
import { linkPage, linkQuery, parseLinkHeader } from './link';
import { BRANCH_PROTECTION_QUERY, MAX_NODE_IDS, NODE_ID } from './queries';
import { type RetryOptions, withRateLimitRetry } from './retry';
import { scanWithConcurrency } from '../lib/scan';
import type {
  Automation,
  AutomationPayload,
  AutomationRevision,
  AutomationRun,
  AutomationType,
  BypassActor,
  GitHubOrg,
  GitHubUser,
  ModelPolicies,
  Repository,
  Ruleset,
  RulesetSummary,
  RulesetVersion,
  ToolCatalog,
  TriggerDefinition,
  TriggerField,
  TriggerFieldSchema,
} from './types';

const MAX_PAGES = 1000;
const enc = encodeURIComponent;

export interface CallOptions {
  /** Cancels the HTTP request itself. */
  signal?: AbortSignal;
  /** Cancels rate-limit waits only. Defaults to `signal`. */
  waitSignal?: AbortSignal;
  onWait?: RetryOptions['onWait'];
  /** Sent at once on a turn taken earlier with `client.reserve`, and never resent after a rate limit. */
  reserved?: boolean;
}

export interface PageProgress {
  /** The page number this batch came from. Parallel pages can arrive out of order. */
  page: number;
  pagesLoaded: number;
  lastPage?: number;
  itemsLoaded: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const optionalNumber = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);
const stringList = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : undefined;
const numberList = (value: unknown): number[] | undefined =>
  Array.isArray(value) ? value.filter((entry): entry is number => typeof entry === 'number') : undefined;

function call<T>(
  client: GitHubClient,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  options: CallOptions & { query?: Record<string, QueryValue>; body?: unknown; ifNoneMatch?: string; readOnly?: boolean } = {},
) {
  const send = () =>
    client.request<T>(method, path, {
      query: options.query,
      body: options.body,
      signal: options.signal,
      waitSignal: options.waitSignal,
      reserved: options.reserved,
      ifNoneMatch: options.ifNoneMatch,
      readOnly: options.readOnly,
    });
  // A reserved request is one step of a read-then-write; after a rate limit the caller starts over rather than resending.
  if (options.reserved) return send();
  return withRateLimitRetry(send, { signal: options.waitSignal ?? options.signal, onWait: options.onWait });
}

async function paginate<T>(
  client: GitHubClient,
  path: string,
  options: CallOptions & {
    query?: Record<string, QueryValue>;
    extract: (data: unknown) => T[];
    onPage?: (items: T[], progress: PageProgress) => void;
    /** Fetch the remaining pages this many at a time once page 1 reveals the last page number. */
    parallel?: number;
  },
): Promise<T[]> {
  const baseQuery: Record<string, QueryValue> = { per_page: 100, ...options.query };
  const first = await call<unknown>(client, 'GET', path, { ...options, query: baseQuery });
  const firstItems = options.extract(first.data);
  const links = parseLinkHeader(first.headers.get('link'));
  const lastPage = linkPage(links.last);
  options.onPage?.(firstItems, {
    page: 1,
    pagesLoaded: 1,
    lastPage: lastPage ?? (links.next ? undefined : 1),
    itemsLoaded: firstItems.length,
  });
  if (!links.next) return firstItems;

  // Keep the allowlisted route and take only the page query from GitHub's link, which may use an ID-based path.
  const nextQuery = { ...baseQuery, ...linkQuery(links.next) };

  if ((options.parallel ?? 1) > 1 && lastPage !== undefined && linkPage(links.next) === 2 && lastPage <= MAX_PAGES) {
    const pages: T[][] = [firstItems];
    let itemsLoaded = firstItems.length;
    let pagesLoaded = 1;
    const remaining = Array.from({ length: lastPage - 1 }, (_, index) => index + 2);
    await scanWithConcurrency(
      remaining,
      async (page) => {
        const response = await call<unknown>(client, 'GET', path, { ...options, query: { ...nextQuery, page } });
        return { page, items: options.extract(response.data) };
      },
      {
        concurrency: options.parallel ?? 1,
        signal: options.signal,
        onResult: (_page, { page, items }) => {
          pages[page - 1] = items;
          itemsLoaded += items.length;
          pagesLoaded += 1;
          options.onPage?.(items, { page, pagesLoaded, lastPage, itemsLoaded });
        },
      },
    );
    return pages.flat();
  }

  const items = [...firstItems];
  let query = nextQuery;
  for (let page = 2; page <= MAX_PAGES; page += 1) {
    const response = await call<unknown>(client, 'GET', path, { ...options, query });
    const batch = options.extract(response.data);
    items.push(...batch);
    const pageLinks = parseLinkHeader(response.headers.get('link'));
    options.onPage?.(batch, {
      page,
      pagesLoaded: page,
      lastPage: linkPage(pageLinks.last) ?? (pageLinks.next ? lastPage : page),
      itemsLoaded: items.length,
    });
    if (!pageLinks.next) return items;
    query = { ...query, ...linkQuery(pageLinks.next) };
  }
  throw new Error(`Stopped after ${MAX_PAGES} pages of results.`);
}

const automationsPath = (owner: string, repo: string) => `/agents/repos/${enc(owner)}/${enc(repo)}/automations`;

function parseScopes(header: string | null): string[] | null {
  if (header === null) return null;
  return header
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean);
}

export async function getAuthenticatedUser(client: GitHubClient, options: CallOptions = {}) {
  const response = await call<unknown>(client, 'GET', '/user', options);
  if (!isRecord(response.data) || typeof response.data.login !== 'string') {
    throw new UnexpectedResponseError('the signed-in user');
  }
  return {
    user: response.data as unknown as GitHubUser,
    /** `null` for fine-grained tokens, which have no OAuth scopes. */
    oauthScopes: parseScopes(response.headers.get('x-oauth-scopes')),
  };
}

export async function getOrganization(client: GitHubClient, org: string, options: CallOptions = {}) {
  const response = await call<unknown>(client, 'GET', `/orgs/${enc(org)}`, options);
  if (!isRecord(response.data) || typeof response.data.login !== 'string') {
    throw new UnexpectedResponseError('the organization');
  }
  return response.data as unknown as GitHubOrg;
}

export function listOrgRepositories(
  client: GitHubClient,
  org: string,
  options: CallOptions & { onPage?: (items: Repository[], progress: PageProgress) => void } = {},
) {
  return paginate<Repository>(client, `/orgs/${enc(org)}/repos`, {
    ...options,
    parallel: 6,
    query: { type: 'all', sort: 'full_name', direction: 'asc' },
    extract: (data) => {
      if (!Array.isArray(data)) throw new UnexpectedResponseError('organization repositories');
      return data as Repository[];
    },
  });
}

/**
 * Every automation the signed-in user created, across all repositories they can read, in one paginated list.
 * Far cheaper than listing each repository, but it excludes shared automations other people created.
 */
export function listUserAutomations(client: GitHubClient, options: CallOptions & { type?: AutomationType } = {}) {
  return paginate<Automation>(client, '/agents/automations', {
    ...options,
    parallel: 4,
    query: { type: options.type },
    extract: (data) => {
      if (Array.isArray(data)) return data as Automation[];
      if (isRecord(data) && Array.isArray(data.automations)) return data.automations as Automation[];
      throw new UnexpectedResponseError('your automations');
    },
  });
}

export function listRepoAutomations(
  client: GitHubClient,
  owner: string,
  repo: string,
  options: CallOptions & { type?: AutomationType } = {},
) {
  return paginate<Automation>(client, automationsPath(owner, repo), {
    ...options,
    query: { type: options.type },
    extract: (data) => {
      if (!isRecord(data) || !Array.isArray(data.automations)) {
        throw new UnexpectedResponseError('repository automations');
      }
      return data.automations as Automation[];
    },
  });
}

function assertAutomation(data: unknown): Automation {
  if (!isRecord(data) || typeof data.id !== 'string' || typeof data.name !== 'string') {
    throw new UnexpectedResponseError('the automation');
  }
  return data as unknown as Automation;
}

export async function getAutomation(
  client: GitHubClient,
  owner: string,
  repo: string,
  id: string,
  options: CallOptions = {},
) {
  const response = await call<unknown>(client, 'GET', `${automationsPath(owner, repo)}/${enc(id)}`, options);
  return assertAutomation(response.data);
}

export async function createAutomation(
  client: GitHubClient,
  owner: string,
  repo: string,
  payload: AutomationPayload,
  options: CallOptions = {},
) {
  const response = await call<unknown>(client, 'POST', automationsPath(owner, repo), { ...options, body: payload });
  return assertAutomation(response.data);
}

export async function updateAutomation(
  client: GitHubClient,
  owner: string,
  repo: string,
  id: string,
  payload: AutomationPayload,
  options: CallOptions = {},
) {
  const response = await call<unknown>(client, 'PATCH', `${automationsPath(owner, repo)}/${enc(id)}`, {
    ...options,
    body: payload,
  });
  return assertAutomation(response.data);
}

export async function deleteAutomation(
  client: GitHubClient,
  owner: string,
  repo: string,
  id: string,
  options: CallOptions = {},
) {
  await call<unknown>(client, 'DELETE', `${automationsPath(owner, repo)}/${enc(id)}`, options);
}

/** Starts an automation now. GitHub accepts the run and creates its task in the background. */
export async function runAutomation(
  client: GitHubClient,
  owner: string,
  repo: string,
  id: string,
  context: string | undefined,
  options: CallOptions = {},
): Promise<AutomationRun> {
  const body = context ? { event: 'manual', context } : { event: 'manual' };
  const response = await call<unknown>(client, 'POST', `${automationsPath(owner, repo)}/${enc(id)}/tasks`, { ...options, body });
  const data = response.data;
  if (!isRecord(data) || typeof data.task_id !== 'string') throw new UnexpectedResponseError('the automation run');
  return { task_id: data.task_id, automation_id: text(data.automation_id) || id, event: text(data.event) || 'manual' };
}

/** Whether any branch is protected, by a classic branch protection rule or a ruleset. */
/** Whether any branch is protected, by a classic rule or a ruleset, and the ETag GitHub sent with that answer. */
export interface ProtectedBranches {
  protected: boolean;
  etag: string | null;
}

/**
 * Branch protection for many repositories in one GraphQL query. **Yes** when an active branch ruleset applies, or a
 * classic rule protects one of the first 20 branches (GitHub shows that to non-admins), or, for an admin, any classic
 * rule exists. **No** when every branch was seen unprotected and no active ruleset applies, or, for an admin, when no
 * classic rule exists either. Anything else is left out, to be checked over REST.
 */
export async function queryBranchProtection(
  client: GitHubClient,
  repos: readonly Repository[],
  options: CallOptions = {},
): Promise<Map<number, 'yes' | 'no'>> {
  const asked = repos.filter((repo) => repo.node_id && NODE_ID.test(repo.node_id)).slice(0, MAX_NODE_IDS);
  const answers = new Map<number, 'yes' | 'no'>();
  if (asked.length === 0) return answers;
  // Admins see the classic rule count, so branches are only listed when the token isn't an admin of every repository.
  const refs = asked.some((repo) => !repo.permissions?.admin);
  const response = await call<unknown>(client, 'POST', '/graphql', {
    ...options,
    readOnly: true,
    body: { query: BRANCH_PROTECTION_QUERY, variables: { ids: asked.map((repo) => repo.node_id), refs } },
  });
  const nodes = isRecord(response.data) && isRecord(response.data.data) ? response.data.data.nodes : undefined;
  if (!Array.isArray(nodes)) throw new UnexpectedResponseError('the branch protection query');
  for (const [index, node] of nodes.entries()) {
    const repo = asked[index];
    if (!repo || !isRecord(node) || node.databaseId !== repo.id) continue;
    // An empty repository has no branches to protect.
    if (node.isEmpty === true) {
      answers.set(repo.id, 'no');
      continue;
    }
    const rulesets = isRecord(node.rulesets) ? node.rulesets : undefined;
    const refs = isRecord(node.refs) ? node.refs : undefined;
    const branches = Array.isArray(refs?.nodes) ? refs.nodes.filter(isRecord) : undefined;
    const admin = node.viewerPermission === 'ADMIN';
    const classic = isRecord(node.branchProtectionRules) ? node.branchProtectionRules.totalCount : undefined;
    if (Array.isArray(rulesets?.nodes) && rulesets.nodes.some((ruleset) => isRecord(ruleset) && ruleset.enforcement === 'ACTIVE')) {
      answers.set(repo.id, 'yes');
    } else if (branches?.some((branch) => isRecord(branch.refUpdateRule))) {
      answers.set(repo.id, 'yes');
    } else if (admin && typeof classic === 'number' && classic > 0) {
      answers.set(repo.id, 'yes');
    } else if (rulesets && !(isRecord(rulesets.pageInfo) && rulesets.pageInfo.hasNextPage === true)) {
      const everyBranchSeen = branches !== undefined && typeof refs?.totalCount === 'number' && refs.totalCount <= branches.length;
      if (everyBranchSeen || (admin && classic === 0)) answers.set(repo.id, 'no');
    }
  }
  return answers;
}

/**
 * Whether any branch is protected. Given an earlier answer, it asks GitHub whether that answer changed: an unchanged
 * one comes back as 304 Not Modified, which doesn't count against the hourly rate limit.
 */
export async function checkProtectedBranches(
  client: GitHubClient,
  owner: string,
  repo: string,
  previous?: ProtectedBranches,
  options: CallOptions = {},
): Promise<ProtectedBranches> {
  const response = await call<unknown>(client, 'GET', `/repos/${enc(owner)}/${enc(repo)}/branches`, {
    ...options,
    query: { protected: true, per_page: 1 },
    ifNoneMatch: previous?.etag ?? undefined,
  });
  if (response.status === 304 && previous) return previous;
  if (!Array.isArray(response.data)) throw new UnexpectedResponseError('the repository branches');
  return { protected: response.data.length > 0, etag: response.headers.get('etag') };
}

/** Every branch ruleset that applies to a repository: its own, and the organization's and enterprise's. */
export function listRepoRulesets(client: GitHubClient, owner: string, repo: string, options: CallOptions = {}) {
  return paginate<RulesetSummary>(client, `/repos/${enc(owner)}/${enc(repo)}/rulesets`, {
    ...options,
    query: { includes_parents: true, targets: 'branch' },
    extract: (data) => {
      if (!Array.isArray(data)) throw new UnexpectedResponseError('the repository rulesets');
      return data.filter(isRecord).flatMap((ruleset) => {
        if (typeof ruleset.id !== 'number') return [];
        return [
          {
            id: ruleset.id,
            name: text(ruleset.name),
            target: text(ruleset.target) || undefined,
            enforcement: text(ruleset.enforcement) || undefined,
            source_type: (text(ruleset.source_type) || undefined) as RulesetSummary['source_type'],
            source: text(ruleset.source) || undefined,
          },
        ];
      });
    },
  });
}

function parseBypassActors(value: unknown): BypassActor[] | undefined {
  return Array.isArray(value)
    ? value.filter(isRecord).map((actor) => ({
        actor_id: typeof actor.actor_id === 'number' ? actor.actor_id : null,
        actor_type: text(actor.actor_type),
        bypass_mode: text(actor.bypass_mode) || undefined,
      }))
    : undefined;
}

function assertRuleset(data: unknown): Ruleset {
  if (!isRecord(data) || typeof data.id !== 'number' || typeof data.name !== 'string') {
    throw new UnexpectedResponseError('the ruleset');
  }
  return {
    id: data.id,
    name: data.name,
    target: text(data.target) || undefined,
    enforcement: text(data.enforcement) || undefined,
    bypass_actors: parseBypassActors(data.bypass_actors),
    updated_at: text(data.updated_at) || undefined,
  };
}

/** Where a ruleset lives: a repository's own rulesets, the organization's, or the enterprise's. */
export type RulesetScope =
  | { kind: 'repository'; owner: string; repo: string }
  | { kind: 'organization'; org: string }
  | { kind: 'enterprise'; enterprise: string };

function rulesetPath(scope: RulesetScope, id: number): string {
  if (scope.kind === 'repository') return `/repos/${enc(scope.owner)}/${enc(scope.repo)}/rulesets/${id}`;
  if (scope.kind === 'organization') return `/orgs/${enc(scope.org)}/rulesets/${id}`;
  return `/enterprises/${enc(scope.enterprise)}/rulesets/${id}`;
}

export async function getRuleset(client: GitHubClient, scope: RulesetScope, id: number, options: CallOptions = {}) {
  const response = await call<unknown>(client, 'GET', rulesetPath(scope, id), options);
  return assertRuleset(response.data);
}

/** Replaces a ruleset's bypass list and leaves the rest of the ruleset as it is. */
export async function setRulesetBypassActors(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  actors: readonly BypassActor[],
  options: CallOptions = {},
) {
  const response = await call<unknown>(client, 'PUT', rulesetPath(scope, id), { ...options, body: { bypass_actors: actors } });
  return assertRuleset(response.data);
}

/** The ruleset's most recent saved versions, newest first. */
export async function listRulesetHistory(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  options: CallOptions = {},
): Promise<RulesetVersion[]> {
  const response = await call<unknown>(client, 'GET', `${rulesetPath(scope, id)}/history`, {
    ...options,
    query: { per_page: 30 },
  });
  if (!Array.isArray(response.data)) throw new UnexpectedResponseError('the ruleset history');
  return response.data
    .filter(isRecord)
    .flatMap((version) =>
      typeof version.version_id === 'number'
        ? [
            {
              version_id: version.version_id,
              actor_id: isRecord(version.actor) && typeof version.actor.id === 'number' ? version.actor.id : null,
              updated_at: text(version.updated_at),
            },
          ]
        : [],
    )
    .sort((a, b) => b.version_id - a.version_id);
}

/** The bypass list as it was at one version, or `undefined` when GitHub doesn't show it to this token. */
export async function getRulesetVersionBypass(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  versionId: number,
  options: CallOptions = {},
): Promise<BypassActor[] | undefined> {
  const response = await call<unknown>(client, 'GET', `${rulesetPath(scope, id)}/history/${versionId}`, options);
  if (!isRecord(response.data) || !isRecord(response.data.state)) throw new UnexpectedResponseError('the ruleset version');
  return parseBypassActors(response.data.state.bypass_actors);
}

/** The automation's most recent revisions, newest first, each with the automation as it was then. */
export async function listAutomationRevisions(
  client: GitHubClient,
  owner: string,
  repo: string,
  id: string,
  options: CallOptions = {},
): Promise<AutomationRevision[]> {
  const response = await call<unknown>(client, 'GET', `${automationsPath(owner, repo)}/${enc(id)}/revisions`, {
    ...options,
    query: { per_page: 30 },
  });
  if (!isRecord(response.data) || !Array.isArray(response.data.revisions)) {
    throw new UnexpectedResponseError('the automation revisions');
  }
  return response.data.revisions
    .filter(isRecord)
    .flatMap((revision) =>
      typeof revision.id === 'string' && typeof revision.revision_number === 'number'
        ? [
            {
              id: revision.id,
              revision_number: revision.revision_number,
              editor_id: isRecord(revision.editor) && typeof revision.editor.id === 'number' ? revision.editor.id : null,
              changed_at: text(revision.changed_at),
              snapshot:
                isRecord(revision.snapshot) && typeof revision.snapshot.name === 'string'
                  ? (revision.snapshot as unknown as Automation)
                  : undefined,
            },
          ]
        : [],
    )
    .sort((a, b) => b.revision_number - a.revision_number);
}

function normalizeSchema(schema: Record<string, unknown>): TriggerFieldSchema {
  switch (schema.type) {
    case 'array': {
      const items = isRecord(schema.items) ? schema.items : {};
      return {
        type: 'array',
        items: { type: 'string', enum: stringList(items.enum), minLength: optionalNumber(items.minLength) },
        minItems: optionalNumber(schema.minItems),
        maxItems: optionalNumber(schema.maxItems),
        uniqueItems: schema.uniqueItems === true,
      };
    }
    case 'integer':
      return {
        type: 'integer',
        enum: numberList(schema.enum),
        minimum: optionalNumber(schema.minimum),
        maximum: optionalNumber(schema.maximum),
      };
    case 'boolean':
      return { type: 'boolean' };
    default:
      return { type: 'string', enum: stringList(schema.enum), minLength: optionalNumber(schema.minLength) };
  }
}

function normalizeField(field: Record<string, unknown>): TriggerField {
  const id = text(field.id);
  return {
    id,
    label: text(field.label) || id,
    required: field.required === true,
    description: text(field.description) || undefined,
    schema: normalizeSchema(isRecord(field.schema) ? field.schema : {}),
  };
}

export function normalizeTriggerDefinitions(data: unknown): TriggerDefinition[] {
  if (!Array.isArray(data)) throw new UnexpectedResponseError('available triggers');
  return data
    .filter(isRecord)
    .filter((trigger) => typeof trigger.id === 'string' && trigger.id !== '')
    .map((trigger) => ({
      id: text(trigger.id),
      title: text(trigger.title) || text(trigger.id),
      description: text(trigger.description),
      fields: (Array.isArray(trigger.fields) ? trigger.fields : [])
        .filter(isRecord)
        .filter((field) => typeof field.id === 'string' && field.id !== '')
        .map(normalizeField),
    }));
}

export async function listAvailableTriggers(
  client: GitHubClient,
  owner: string,
  repo: string,
  options: CallOptions = {},
): Promise<TriggerDefinition[]> {
  const response = await call<unknown>(client, 'GET', `${automationsPath(owner, repo)}/available-triggers`, options);
  return normalizeTriggerDefinitions(response.data);
}

export function normalizeToolCatalog(data: unknown): ToolCatalog {
  if (!isRecord(data)) throw new UnexpectedResponseError('available tools');
  const groups = Array.isArray(data.tool_groups) ? data.tool_groups : [];
  const servers = Array.isArray(data.mcp_servers) ? data.mcp_servers : [];
  return {
    tool_groups: groups.filter(isRecord).map((group) => ({
      id: text(group.id),
      title: text(group.title) || text(group.id),
      tools: (Array.isArray(group.tools) ? group.tools : [])
        .filter(isRecord)
        .filter((tool) => typeof tool.id === 'string' && tool.id !== '')
        .map((tool) => ({
          id: text(tool.id),
          title: text(tool.title) || text(tool.id),
          description: text(tool.description),
          scope: tool.scope === 'read' || tool.scope === 'write' ? tool.scope : undefined,
        })),
    })),
    mcp_servers: servers
      .filter(isRecord)
      .filter((server) => typeof server.name === 'string' && server.name !== '')
      .map((server) => ({
        name: text(server.name),
        supports_wildcard: server.supports_wildcard === true,
        tools: (Array.isArray(server.tools) ? server.tools : [])
          .filter(isRecord)
          .filter((tool) => typeof tool.id === 'string' && tool.id !== '')
          .map((tool) => ({ id: text(tool.id) })),
      })),
  };
}

export async function listAvailableTools(
  client: GitHubClient,
  owner: string,
  repo: string,
  options: CallOptions = {},
): Promise<ToolCatalog> {
  const response = await call<unknown>(client, 'GET', `${automationsPath(owner, repo)}/available-tools`, options);
  return normalizeToolCatalog(response.data);
}

export async function getModelPolicies(client: GitHubClient, org: string, options: CallOptions = {}) {
  const response = await call<unknown>(client, 'GET', `/orgs/${enc(org)}/copilot/model-policies`, options);
  const data = response.data;
  if (!isRecord(data) || !Array.isArray(data.models)) throw new UnexpectedResponseError('model policies');
  return data as unknown as ModelPolicies;
}
