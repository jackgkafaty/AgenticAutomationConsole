import { BACKGROUND_CONNECTIONS, type GitHubClient, type QueryValue, UnexpectedResponseError } from './client';
import { linkPage, linkQuery, parseLinkHeader } from './link';
import { type RetryOptions, withRateLimitRetry } from './retry';
import { scanWithConcurrency } from '../lib/scan';
import type {
  AgentSession,
  AgentTask,
  AgentTaskDetail,
  Automation,
  AutomationPayload,
  AutomationRevision,
  AutomationRun,
  AutomationType,
  BypassActor,
  CustomPropertyDefinition,
  GitHubOrg,
  GitHubUser,
  ModelPolicies,
  OrganizationSummary,
  PropertyAssignment,
  PropertyValue,
  PropertyValueType,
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
  /**
   * How many times a rate-limited request waits and is sent again (default 3). GitHub refused it, so nothing was
   * written and sending it again can't duplicate anything. Bulk jobs wait as long as GitHub asks.
   */
  rateLimitRetries?: number;
  /** Nobody is waiting on this read right now, as in a scan, so it uses only the connections kept for background reads. */
  background?: boolean;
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
      background: options.background,
    });
  // A reserved request is one step of a read-then-write; after a rate limit the caller starts over rather than resending.
  if (options.reserved) return send();
  return withRateLimitRetry(send, {
    signal: options.waitSignal ?? options.signal,
    onWait: options.onWait,
    maxRetries: options.rateLimitRetries,
  });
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

/** The organizations the signed-in user belongs to, to choose one after signing in. */
export function listUserOrganizations(client: GitHubClient, options: CallOptions = {}) {
  return paginate<OrganizationSummary>(client, '/user/orgs', {
    ...options,
    extract: (data) => {
      if (!Array.isArray(data)) throw new UnexpectedResponseError('your organizations');
      return data.filter(
        (org): org is OrganizationSummary => isRecord(org) && typeof org.login === 'string' && typeof org.avatar_url === 'string',
      );
    },
  });
}

export function listOrgRepositories(
  client: GitHubClient,
  org: string,
  options: CallOptions & { onPage?: (items: Repository[], progress: PageProgress) => void } = {},
) {
  return paginate<Repository>(client, `/orgs/${enc(org)}/repos`, {
    background: true,
    ...options,
    parallel: BACKGROUND_CONNECTIONS,
    query: { type: 'all', sort: 'full_name', direction: 'asc' },
    extract: (data) => {
      if (!Array.isArray(data)) throw new UnexpectedResponseError('organization repositories');
      return data as Repository[];
    },
  });
}

/**
 * Every automation the signed-in user created, across all repositories they can read. The local server reads GitHub's
 * pages many at once and streams them, since GitHub can take minutes a page for someone with thousands; `onPage` gets
 * each page as it arrives, in any order. Far cheaper than listing each repository, but it excludes shared automations
 * other people created.
 */
export async function listUserAutomations(
  client: GitHubClient,
  options: CallOptions & { type?: AutomationType; onPage?: (items: Automation[], progress: PageProgress) => void } = {},
): Promise<Automation[]> {
  const pages = new Map<number, Automation[]>();
  let itemsLoaded = 0;
  await client.userAutomations(
    options.type,
    (page, data) => {
      if (!Array.isArray(data)) throw new UnexpectedResponseError('your automations');
      const items = data.filter((automation): automation is Automation => isRecord(automation) && typeof automation.id === 'string');
      pages.set(page, items);
      itemsLoaded += items.length;
      options.onPage?.(items, { page, pagesLoaded: pages.size, itemsLoaded });
    },
    options.signal,
  );
  return [...pages].sort(([a], [b]) => a - b).flatMap(([, items]) => items);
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

const NANO_PER_AI_CREDIT = 1_000_000_000;

function agentTask(value: unknown): AgentTask | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null;
  let branch: AgentTask['branch'];
  for (const artifact of Array.isArray(value.artifacts) ? value.artifacts : []) {
    if (isRecord(artifact) && artifact.type === 'branch' && isRecord(artifact.data) && typeof artifact.data.head_ref === 'string') {
      branch = { head: artifact.data.head_ref, base: text(artifact.data.base_ref) };
    }
  }
  return {
    id: value.id,
    name: text(value.name),
    state: text(value.state) || 'unknown',
    created_at: text(value.created_at),
    updated_at: text(value.updated_at) || undefined,
    branch,
    html_url: text(value.html_url) || undefined,
  };
}

function agentSession(value: unknown): AgentSession[] {
  if (!isRecord(value) || typeof value.id !== 'string') return [];
  const usage = isRecord(value.usage) ? value.usage : {};
  return [
    {
      id: value.id,
      state: text(value.state) || 'unknown',
      created_at: text(value.created_at),
      completed_at: text(value.completed_at) || undefined,
      model: text(value.model) || undefined,
      aiCredits: usage.type === 'ai_credits' && typeof usage.amount === 'number' ? usage.amount / NANO_PER_AI_CREDIT : undefined,
      error: isRecord(value.error) ? text(value.error.message) || undefined : undefined,
    },
  ];
}

/** An automation's most recent runs, newest first. */
export async function listAutomationRuns(
  client: GitHubClient,
  owner: string,
  repo: string,
  automationId: string,
  options: CallOptions & { perPage?: number } = {},
): Promise<AgentTask[]> {
  const { perPage = 10, ...rest } = options;
  const response = await call<unknown>(client, 'GET', `${automationsPath(owner, repo)}/${enc(automationId)}/tasks`, {
    ...rest,
    query: { per_page: perPage },
    readOnly: true,
  });
  const data = response.data;
  if (!isRecord(data) || !Array.isArray(data.tasks)) throw new UnexpectedResponseError('the automation’s runs');
  return data.tasks.map(agentTask).filter((task): task is AgentTask => task !== null);
}

/** One run, with its sessions. GitHub creates a run in the background, so a run just started can be missing briefly. */
export async function getAgentTask(
  client: GitHubClient,
  owner: string,
  repo: string,
  taskId: string,
  options: CallOptions = {},
): Promise<AgentTaskDetail> {
  const response = await call<unknown>(client, 'GET', `/agents/repos/${enc(owner)}/${enc(repo)}/tasks/${enc(taskId)}`, {
    ...options,
    readOnly: true,
  });
  const data = response.data;
  const task = agentTask(data);
  if (!task || !isRecord(data)) throw new UnexpectedResponseError('the run');
  return { ...task, sessions: (Array.isArray(data.sessions) ? data.sessions : []).flatMap(agentSession) };
}

/** Whether any branch is protected, by a classic rule or a ruleset, and the ETag GitHub sent with that answer. */
export interface ProtectedBranches {
  protected: boolean;
  etag: string | null;
  /** GitHub's hourly REST quota after this request: what's left, the hourly limit, and when it resets (epoch seconds). */
  quota?: { remaining: number; limit?: number; resetAt: number };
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
  const remaining = Number(response.headers.get('x-ratelimit-remaining'));
  const resetAt = Number(response.headers.get('x-ratelimit-reset'));
  const limit = Number(response.headers.get('x-ratelimit-limit'));
  const known = response.headers.has('x-ratelimit-remaining') && Number.isFinite(remaining) && Number.isFinite(resetAt);
  const quota = known ? { remaining, resetAt, ...(Number.isFinite(limit) && limit > 0 ? { limit } : {}) } : undefined;
  if (response.status === 304 && previous) return { ...previous, quota };
  if (!Array.isArray(response.data)) throw new UnexpectedResponseError('the repository branches');
  return { protected: response.data.length > 0, etag: response.headers.get('etag'), quota };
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

/** How many versions or revisions one history read returns: the most GitHub allows. */
export const HISTORY_PAGE_SIZE = 100;

/** The ruleset's most recent saved versions, newest first. */
export async function listRulesetHistory(
  client: GitHubClient,
  scope: RulesetScope,
  id: number,
  options: CallOptions = {},
): Promise<RulesetVersion[]> {
  const response = await call<unknown>(client, 'GET', `${rulesetPath(scope, id)}/history`, {
    ...options,
    query: { per_page: HISTORY_PAGE_SIZE },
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
    query: { per_page: HISTORY_PAGE_SIZE },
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

const VALUE_TYPES: readonly PropertyValueType[] = ['string', 'single_select', 'multi_select', 'true_false', 'url'];
const propertySchemaPath = (org: string) => `/orgs/${enc(org)}/properties/schema`;

function propertyValue(value: unknown): PropertyValue | undefined {
  if (value === null || typeof value === 'string') return value;
  return stringList(value);
}

export function normalizePropertyDefinition(data: unknown): CustomPropertyDefinition | null {
  if (!isRecord(data) || typeof data.property_name !== 'string') return null;
  const valueType = VALUE_TYPES.find((type) => type === data.value_type);
  if (!valueType) return null;
  const editableBy = data.values_editable_by === 'org_and_repo_actors' || data.values_editable_by === 'org_actors' ? data.values_editable_by : null;
  return {
    property_name: data.property_name,
    value_type: valueType,
    source_type: data.source_type === 'enterprise' ? 'enterprise' : 'organization',
    required: data.required === true,
    default_value: propertyValue(data.default_value) ?? null,
    description: typeof data.description === 'string' ? data.description : null,
    allowed_values: stringList(data.allowed_values) ?? null,
    values_editable_by: editableBy,
    regex: typeof data.regex === 'string' ? data.regex : null,
    require_explicit_values: data.require_explicit_values === true,
  };
}

/**
 * The organization's custom property definitions. With the ETag of an earlier answer, GitHub replies 304 when nothing
 * changed, which doesn't count against the rate limit, and `definitions` is then `null`.
 */
export async function listPropertySchema(
  client: GitHubClient,
  org: string,
  options: CallOptions & { etag?: string } = {},
): Promise<{ definitions: CustomPropertyDefinition[] | null; etag: string | null }> {
  const response = await call<unknown>(client, 'GET', propertySchemaPath(org), { ...options, ifNoneMatch: options.etag });
  const etag = response.headers.get('etag');
  if (response.status === 304) return { definitions: null, etag: etag ?? options.etag ?? null };
  if (!Array.isArray(response.data)) throw new UnexpectedResponseError('custom properties');
  const definitions = response.data
    .map(normalizePropertyDefinition)
    .filter((definition): definition is CustomPropertyDefinition => definition !== null);
  return { definitions, etag };
}

/** Creates a property or replaces its whole definition: anything left out goes back to GitHub's default. */
export async function putPropertyDefinition(
  client: GitHubClient,
  org: string,
  definition: CustomPropertyDefinition,
  options: CallOptions = {},
): Promise<CustomPropertyDefinition> {
  const body = {
    value_type: definition.value_type,
    required: definition.required ?? false,
    default_value: definition.default_value ?? null,
    description: definition.description ?? null,
    allowed_values: definition.allowed_values ?? null,
    values_editable_by: definition.values_editable_by ?? null,
    regex: definition.regex ?? null,
    require_explicit_values: definition.require_explicit_values ?? false,
  };
  const path = `${propertySchemaPath(org)}/${enc(definition.property_name)}`;
  const response = await call<unknown>(client, 'PUT', path, { ...options, body });
  const saved = normalizePropertyDefinition(response.data);
  if (!saved) throw new UnexpectedResponseError('the custom property');
  return saved;
}

/** Deletes a property, and with it the property's value on every repository. */
export async function deletePropertyDefinition(client: GitHubClient, org: string, name: string, options: CallOptions = {}) {
  await call<unknown>(client, 'DELETE', `${propertySchemaPath(org)}/${enc(name)}`, options);
}

/** GitHub sets values for at most this many repositories in one request. */
export const PROPERTY_VALUES_BATCH = 30;

/**
 * Sets the same property values on up to 30 repositories in one request. The request is all or nothing: if GitHub
 * rejects one repository, none change.
 */
export async function setPropertyValues(
  client: GitHubClient,
  org: string,
  repositoryNames: readonly string[],
  properties: readonly PropertyAssignment[],
  options: CallOptions = {},
) {
  await call<unknown>(client, 'PATCH', `/orgs/${enc(org)}/properties/values`, {
    ...options,
    body: { repository_names: repositoryNames, properties },
  });
}

export interface RepositoryPropertyValues {
  repository_id: number;
  repository_name: string;
  properties: Record<string, PropertyValue>;
}

/** Every repository's custom property values, without the rest of the repository, to refresh values already listed. */
export function listPropertyValues(
  client: GitHubClient,
  org: string,
  options: CallOptions & { onPage?: (items: RepositoryPropertyValues[], progress: PageProgress) => void } = {},
) {
  return paginate<RepositoryPropertyValues>(client, `/orgs/${enc(org)}/properties/values`, {
    background: true,
    ...options,
    parallel: BACKGROUND_CONNECTIONS,
    extract: (data) => {
      if (!Array.isArray(data)) throw new UnexpectedResponseError('custom property values');
      return data.flatMap((entry) => {
        if (!isRecord(entry) || typeof entry.repository_id !== 'number' || !Array.isArray(entry.properties)) return [];
        const properties: Record<string, PropertyValue> = {};
        for (const property of entry.properties) {
          if (!isRecord(property) || typeof property.property_name !== 'string') continue;
          const value = propertyValue(property.value);
          if (value !== undefined && value !== null) properties[property.property_name] = value;
        }
        return [{ repository_id: entry.repository_id, repository_name: text(entry.repository_name), properties }];
      });
    },
  });
}
