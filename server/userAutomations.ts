import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import type { Plugin, ViteDevServer } from 'vite';
import { AUTHORIZATION, GITHUB_API_ORIGIN, GITHUB_API_VERSION, guardRequest, sendJson } from './githubProxy.ts';

export const USER_AUTOMATIONS_PREFIX = '/api/user-automations';
/** The most automations GitHub returns on one page. */
export const PAGE_SIZE = 100;
/**
 * Pages read at once. GitHub's list of the automations someone created takes about as long for one page as for sixteen
 * read together, close to two minutes each once they have thousands, so reading them in turn would take over an hour.
 * Sixteen at a time stays far under GitHub's limit of 100 concurrent requests, and adds only a few to the hourly count.
 */
export const PARALLEL_PAGES = 16;
/** How long page 1 may take before the next pages are asked for alongside it: a slow first page means a long list. */
export const SPECULATE_AFTER_MS = 3_000;
/** 20,000 automations. */
const MAX_PAGES = 200;
const PAGE_TIMEOUT_MS = 5 * 60_000;
/** GitHub can be quiet for minutes between pages, so the stream says it's still waiting this often. */
const HEARTBEAT_MS = 15_000;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const USER_AGENT = 'agentic-automation-console';
/** GitHub's response headers the browser needs to wait out a rate limit or explain why a page failed. */
const FAILURE_HEADERS = [
  'retry-after',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-used',
  'x-ratelimit-reset',
  'x-ratelimit-resource',
  'x-github-request-id',
  'x-github-sso',
  'x-oauth-scopes',
  'x-accepted-oauth-scopes',
  'x-accepted-github-permissions',
];

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
type AutomationType = 'personal' | 'shared';

export type ListRequest = { ok: true; type: AutomationType | null } | { ok: false; status: number; message: string };

/** Checks the request: this path, and at most one `type`, `personal` or `shared`. */
export function parseListRequest(rawUrl: string): ListRequest {
  let url: URL;
  try {
    url = new URL(rawUrl, 'http://localhost');
  } catch {
    return { ok: false, status: 400, message: 'Malformed request URL.' };
  }
  if (url.pathname !== USER_AUTOMATIONS_PREFIX) return { ok: false, status: 404, message: 'Unknown API route.' };
  const keys = [...url.searchParams.keys()];
  if (keys.length > 1 || keys.some((key) => key !== 'type')) {
    return { ok: false, status: 400, message: 'Only a type query parameter is allowed for this route.' };
  }
  const value = url.searchParams.get('type');
  if (value === null) return { ok: true, type: null };
  const type = value === 'shared' ? 'shared' : value === 'personal' ? 'personal' : null;
  return type ? { ok: true, type } : { ok: false, status: 400, message: 'type must be personal or shared.' };
}

/** A page GitHub refused, or the local server couldn't read, passed on as GitHub's status, headers, and body. */
export interface ListFailure {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

class PageFailure extends Error {
  readonly failure: ListFailure;

  constructor(failure: ListFailure) {
    super(`HTTP ${failure.status}`);
    this.failure = failure;
  }
}

const localFailure = (status: number, message: string): ListFailure => ({
  status,
  headers: {},
  body: { message, source: 'local-companion' },
});

async function readCapped(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_PAGE_BYTES) throw new PageFailure(localFailure(502, 'GitHub sent a page of automations too large to pass on.'));
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PAGE_BYTES) {
      await reader.cancel();
      throw new PageFailure(localFailure(502, 'GitHub sent a page of automations too large to pass on.'));
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

async function readPage(
  fetchImpl: FetchLike,
  authorization: string,
  type: AutomationType | null,
  page: number,
  signal: AbortSignal,
): Promise<unknown[]> {
  const query = new URLSearchParams({ per_page: String(PAGE_SIZE), page: String(page) });
  if (type) query.set('type', type);
  const response = await fetchImpl(`${GITHUB_API_ORIGIN}/agents/automations?${query}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: authorization,
      'User-Agent': USER_AGENT,
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
    },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(PAGE_TIMEOUT_MS)]),
  });
  const data = parseJson(await readCapped(response));
  if (!response.ok) {
    const headers: Record<string, string> = {};
    for (const name of FAILURE_HEADERS) {
      const value = response.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    throw new PageFailure({ status: response.status, headers, body: data ?? { message: `GitHub answered HTTP ${response.status}.` } });
  }
  const list = Array.isArray(data) ? data : typeof data === 'object' && data !== null && 'automations' in data ? data.automations : null;
  if (!Array.isArray(list)) throw new PageFailure(localFailure(502, 'GitHub sent a list of automations the console couldn’t read.'));
  return list;
}

const RETRIED_STATUSES = new Set([500, 502, 503, 504]);
/** A pause before asking again for a page GitHub failed, so a struggling GitHub isn't asked again at once. */
const RETRY_AFTER_MS = 5_000;

/** One page, asked for once more when GitHub fails it with a server error or the connection drops. */
async function readPageOnceMore(...args: Parameters<typeof readPage>): Promise<unknown[]> {
  try {
    return await readPage(...args);
  } catch (error) {
    const signal = args[4];
    const passing = error instanceof PageFailure ? RETRIED_STATUSES.has(error.failure.status) : error instanceof TypeError;
    if (!passing || signal.aborted) throw error;
    await delay(RETRY_AFTER_MS, undefined, { signal });
    return readPage(...args);
  }
}

function asFailure(error: unknown): ListFailure {
  if (error instanceof PageFailure) return error.failure;
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return localFailure(504, 'GitHub took more than five minutes to return a page of your automations.');
  }
  return localFailure(502, 'The local server couldn’t reach GitHub to list your automations.');
}

/**
 * Reads every page of the automations the signed-in user created, many at once, handing each page to `onPage` as it
 * arrives, in any order. GitHub's list doesn't say how many pages there are, so pages are asked for in turn until one
 * comes back short; the few already asked for past the end come back empty and are dropped. Page 1 goes first, and the
 * rest join it once it comes back full, or once it has taken a few seconds, the sign of a long list. Reading stops at
 * the first page that can't be read, and the list fails only if that page is part of it: one asked for past the end,
 * which GitHub can fail as slowly as a real one, doesn't count once a short page shows where the end is.
 */
export async function readAllPages(options: {
  fetchImpl: FetchLike;
  authorization: string;
  type: AutomationType | null;
  signal: AbortSignal;
  onPage: (page: number, automations: unknown[]) => void;
  parallel?: number;
  speculateAfterMs?: number;
}): Promise<{ pages: number } | { failure: ListFailure }> {
  const { fetchImpl, authorization, type, signal, onPage } = options;
  const parallel = options.parallel ?? PARALLEL_PAGES;
  const tasks = new Set<Promise<void>>();
  let allowed = 1;
  let next = 1;
  let last = Number.POSITIVE_INFINITY;
  let failure: { page: number; reason: ListFailure } | null = null;

  const read = async (page: number) => {
    const automations = await readPageOnceMore(fetchImpl, authorization, type, page, signal);
    if (automations.length < PAGE_SIZE) last = Math.min(last, page);
    else if (page === 1) allowed = parallel;
    if (automations.length > 0 || page === 1) onPage(page, automations);
  };
  const fill = () => {
    while (tasks.size < allowed && failure === null && !signal.aborted && next <= Math.min(last, MAX_PAGES)) {
      const page = next;
      next += 1;
      const task: Promise<void> = read(page)
        .catch((error: unknown) => {
          // The lowest page that failed decides.
          if (failure === null || page < failure.page) failure = { page, reason: asFailure(error) };
        })
        .finally(() => {
          tasks.delete(task);
          fill();
        });
      tasks.add(task);
    }
  };

  const speculate = setTimeout(() => {
    allowed = parallel;
    fill();
  }, options.speculateAfterMs ?? SPECULATE_AFTER_MS);
  try {
    fill();
    while (tasks.size > 0) await Promise.race(tasks);
  } finally {
    clearTimeout(speculate);
  }
  const failed = failure as { page: number; reason: ListFailure } | null;
  if (failed !== null && failed.page <= last) return { failure: failed.reason };
  if (last > MAX_PAGES) {
    return { failure: localFailure(502, `You have more than ${(MAX_PAGES * PAGE_SIZE).toLocaleString('en-US')} automations; the console lists that many.`) };
  }
  return { pages: last };
}

/**
 * Lists the automations the signed-in user created, for the console's automation list. GitHub can take minutes for
 * someone with thousands, so the local server reads many pages at once (see readAllPages) and streams each one to the
 * browser as it arrives, one JSON object a line: `{ page, automations }`, `{ waiting }` while GitHub is quiet, then
 * `{ done, pages }` or `{ error }`. Only GitHub's own list is read: the token goes nowhere else, nothing from the
 * request reaches GitHub but a fixed type, and redirects aren't followed.
 */
export function createUserAutomations(fetchImpl: FetchLike = fetch) {
  return async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const guardError = guardRequest(request.headers);
      if (guardError) return sendJson(response, 403, guardError);
      const parsed = parseListRequest(request.url ?? '');
      if (!parsed.ok) return sendJson(response, parsed.status, parsed.message);
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET');
        return sendJson(response, 405, 'Only GET is allowed for this route.');
      }
      const authorization = request.headers.authorization;
      if (!authorization || !AUTHORIZATION.test(authorization)) return sendJson(response, 401, 'A GitHub token is required.');

      const stop = new AbortController();
      response.on('close', () => {
        if (!response.writableFinished) stop.abort();
      });
      response.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      const send = (event: unknown) => {
        if (!response.destroyed) response.write(`${JSON.stringify(event)}\n`);
      };
      const heartbeat = setInterval(() => send({ waiting: true }), HEARTBEAT_MS);
      let result: Awaited<ReturnType<typeof readAllPages>>;
      try {
        result = await readAllPages({
          fetchImpl,
          authorization,
          type: parsed.type,
          signal: stop.signal,
          onPage: (page, automations) => send({ page, automations }),
        });
      } finally {
        clearInterval(heartbeat);
      }
      send('failure' in result ? { error: result.failure } : { done: true, pages: result.pages });
      response.end();
    } catch {
      if (!response.headersSent) sendJson(response, 502, 'The local server couldn’t list your automations.');
      else response.destroy();
    }
  };
}

type Middlewares = ViteDevServer['middlewares'];

/** Serves the list of the signed-in user's automations from the Vite dev and preview servers. */
export function userAutomations(): Plugin {
  const handle = createUserAutomations();
  const mount = (middlewares: Middlewares) => {
    middlewares.use((request, response, next) => {
      const url = request.url ?? '';
      if (url !== USER_AUTOMATIONS_PREFIX && !url.startsWith(`${USER_AUTOMATIONS_PREFIX}?`) && !url.startsWith(`${USER_AUTOMATIONS_PREFIX}/`)) {
        next();
        return;
      }
      void handle(request, response);
    });
  };
  return {
    name: 'automation-console:user-automations',
    configureServer(server) {
      mount(server.middlewares);
    },
    configurePreviewServer(server) {
      mount(server.middlewares);
    },
  };
}
