import { type GitHubClient, type QueryValue, UnexpectedResponseError } from './client';
import { linkPage, linkQuery, parseLinkHeader } from './link';
import { type RetryOptions, withRateLimitRetry } from './retry';
import type {
  Automation,
  AutomationPayload,
  AutomationType,
  GitHubOrg,
  GitHubUser,
  ModelPolicies,
  Repository,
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
}

export interface PageProgress {
  page: number;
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
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  options: CallOptions & { query?: Record<string, QueryValue>; body?: unknown } = {},
) {
  return withRateLimitRetry(
    () => client.request<T>(method, path, { query: options.query, body: options.body, signal: options.signal }),
    { signal: options.waitSignal ?? options.signal, onWait: options.onWait },
  );
}

async function paginate<T>(
  client: GitHubClient,
  path: string,
  options: CallOptions & {
    query?: Record<string, QueryValue>;
    extract: (data: unknown) => T[];
    onPage?: (items: T[], progress: PageProgress) => void;
  },
): Promise<T[]> {
  const items: T[] = [];
  let query: Record<string, QueryValue> = { per_page: 100, ...options.query };
  let lastPage: number | undefined;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await call<unknown>(client, 'GET', path, { ...options, query });
    const batch = options.extract(response.data);
    items.push(...batch);
    const links = parseLinkHeader(response.headers.get('link'));
    lastPage = linkPage(links.last) ?? (links.next ? lastPage : page);
    options.onPage?.(batch, { page, lastPage, itemsLoaded: items.length });
    if (!links.next) return items;
    // Keep the allowlisted route and take only the next page's query from GitHub's link.
    query = { ...query, ...linkQuery(links.next) };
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
    query: { type: 'all', sort: 'full_name', direction: 'asc' },
    extract: (data) => {
      if (!Array.isArray(data)) throw new UnexpectedResponseError('organization repositories');
      return data as Repository[];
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
