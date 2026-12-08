import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';
import { AUTHORIZATION, GITHUB_API_ORIGIN, guardRequest, sendJson } from './githubProxy.ts';

export const AGENT_SESSIONS_PREFIX = '/api/agent-sessions';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const EVENTS_PATH = new RegExp(`^${AGENT_SESSIONS_PREFIX}/(${UUID})/events$`, 'i');
const EVENT_ID = new RegExp(`^${UUID}$`, 'i');
/** A session or event ID as the Copilot API URL takes it: a lowercase UUID, which can't name another path. */
const LOWERCASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The Copilot API hosts GitHub assigns by plan: api.githubcopilot.com, or api.<plan>.githubcopilot.com. */
export const COPILOT_API_ORIGIN = /^https:\/\/api(?:\.[a-z0-9-]+)?\.githubcopilot\.com$/;
// The Copilot API version GitHub CLI uses for agent sessions.
const COPILOT_API_VERSION = '2026-01-09';
// The Copilot API takes about as long for 500 events as for 100, so a run that's been going a while loads in a few
// requests. A page too large to pass on, such as one holding long tool output, is asked for again in smaller pieces.
export const EVENTS_PAGE_SIZE = 500;
export const SMALL_EVENTS_PAGE_SIZE = 50;
const USER_AGENT = 'agentic-automation-console';
const UPSTREAM_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const ENDPOINT_TTL_MS = 10 * 60_000;
const ENDPOINT_CACHE_LIMIT = 50;

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type EventsRequest = { ok: true; sessionId: string; after?: string } | { ok: false; status: number; message: string };

/** Checks the request path and query: a session ID, and optionally the event to continue after. */
export function parseEventsRequest(rawUrl: string): EventsRequest {
  const url = new URL(rawUrl, 'http://localhost');
  const match = EVENTS_PATH.exec(url.pathname);
  if (!match) return { ok: false, status: 404, message: 'Unknown API route.' };
  const keys = [...url.searchParams.keys()];
  if (keys.some((key) => key !== 'after') || url.searchParams.getAll('after').length > 1) {
    return { ok: false, status: 400, message: 'Only an after query parameter is allowed for this route.' };
  }
  const after = url.searchParams.get('after') ?? undefined;
  if (after !== undefined && !EVENT_ID.test(after)) return { ok: false, status: 400, message: 'after must be an event ID.' };
  return { ok: true, sessionId: match[1].toLowerCase(), after: after?.toLowerCase() };
}

/** The origin of a Copilot API URL GitHub reported, when it's one of GitHub's Copilot API hosts. */
export function copilotApiOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const bare = url.pathname.replace(/\/+$/, '') === '' && !url.search && !url.hash && !url.username && !url.password;
    return bare && COPILOT_API_ORIGIN.test(url.origin) ? url.origin : null;
  } catch {
    return null;
  }
}

class UpstreamError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * The Copilot API URL for one page of a session's events, checked where it's built: the origin must be one of
 * GitHub's Copilot API hosts, and the session and event IDs lowercase UUIDs. The session ID is also encoded as a single
 * path segment, and the finished URL must still be on that origin and that one path, so nothing a request carries can
 * point it at another host or another Copilot API route.
 */
export function sessionEventsUrl(origin: string, sessionId: string, pageSize: number, after?: string): string {
  if (copilotApiOrigin(origin) !== origin) throw new UpstreamError(502, 'GitHub reported a Copilot API host the console doesn’t use.');
  if (!LOWERCASE_ID.test(sessionId)) throw new UpstreamError(400, 'A run’s session ID is a UUID.');
  if (after !== undefined && !LOWERCASE_ID.test(after)) throw new UpstreamError(400, 'after must be an event ID.');
  const query = new URLSearchParams({ page_size: String(pageSize) });
  if (after !== undefined) query.set('after', after);
  const path = `/agents/sessions/${encodeURIComponent(sessionId)}/events`;
  const url = new URL(`${origin}${path}?${query}`);
  if (url.origin !== origin || url.pathname !== path) throw new UpstreamError(400, 'A run’s session ID is a UUID.');
  return url.href;
}

class TooLargeError extends UpstreamError {
  constructor() {
    super(502, 'The run’s log page is too large to show.');
  }
}

async function readCapped(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) throw new TooLargeError();
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new TooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function upstreamFailure(status: number, what: string): UpstreamError {
  if (status === 401) return new UpstreamError(401, 'GitHub didn’t accept this token.');
  if (status === 403) {
    return new UpstreamError(
      403,
      `This token can’t read ${what}. Sign in with the token \`gh auth token\` prints, or a token with Copilot access.`,
    );
  }
  if (status === 404) return new UpstreamError(404, 'GitHub didn’t find this run’s session. It may not have started yet.');
  if (status === 429) return new UpstreamError(429, 'GitHub is limiting requests for now. The log continues shortly.');
  return new UpstreamError(502, `GitHub couldn’t return ${what} (HTTP ${status}).`);
}

/**
 * Reads agent session events from the Copilot API with the signed-in token, for the console's live run view. The
 * account's Copilot API host comes from GitHub's GraphQL API and must be one of GitHub's Copilot hosts. It's kept
 * for a few minutes by a hash of the token, never the token itself. Requests go to nothing else: no redirects are
 * followed, and responses are size-limited. Event content is passed through unread and never logged.
 */
export function createAgentSessions(fetchImpl: FetchLike = fetch) {
  const endpoints = new Map<string, { origin: string; expires: number }>();

  const copilotApiFor = async (token: string, signal: AbortSignal): Promise<string> => {
    const key = createHash('sha256').update(token).digest('hex');
    const cached = endpoints.get(key);
    if (cached && cached.expires > Date.now()) return cached.origin;
    const response = await fetchImpl(`${GITHUB_API_ORIGIN}/graphql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({ query: 'query { viewer { copilotEndpoints { api } } }' }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw upstreamFailure(response.status, 'your Copilot settings');
    const data = JSON.parse(await readCapped(response)) as { data?: { viewer?: { copilotEndpoints?: { api?: unknown } } } };
    const origin = copilotApiOrigin(data.data?.viewer?.copilotEndpoints?.api);
    if (!origin) throw new UpstreamError(403, 'This account has no Copilot API to read runs from.');
    if (endpoints.size >= ENDPOINT_CACHE_LIMIT) endpoints.delete(endpoints.keys().next().value as string);
    endpoints.set(key, { origin, expires: Date.now() + ENDPOINT_TTL_MS });
    return origin;
  };

  return async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const guardError = guardRequest(request.headers);
      if (guardError) return sendJson(response, 403, guardError);
      const parsed = parseEventsRequest(request.url ?? '');
      if (!parsed.ok) return sendJson(response, parsed.status, parsed.message);
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET');
        return sendJson(response, 405, 'Only GET is allowed for this route.');
      }
      const authorization = request.headers.authorization;
      if (!authorization || !AUTHORIZATION.test(authorization)) return sendJson(response, 401, 'A GitHub token is required.');
      const token = authorization.slice(authorization.indexOf(' ') + 1);

      const stop = new AbortController();
      response.on('close', () => {
        if (!response.writableFinished) stop.abort();
      });
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]);
      const origin = await copilotApiFor(token, signal);
      const readPage = async (pageSize: number) => {
        const upstream = await fetchImpl(sessionEventsUrl(origin, parsed.sessionId, pageSize, parsed.after), {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            'User-Agent': USER_AGENT,
            'X-GitHub-Api-Version': COPILOT_API_VERSION,
          },
          redirect: 'error',
          signal,
        });
        if (!upstream.ok) throw upstreamFailure(upstream.status, 'this run’s log');
        return JSON.parse(await readCapped(upstream)) as { events?: unknown; total?: unknown };
      };
      let pageSize = EVENTS_PAGE_SIZE;
      let body: { events?: unknown; total?: unknown };
      try {
        body = await readPage(pageSize);
      } catch (error) {
        if (!(error instanceof TooLargeError)) throw error;
        pageSize = SMALL_EVENTS_PAGE_SIZE;
        body = await readPage(pageSize);
      }
      if (!Array.isArray(body.events)) throw new UpstreamError(502, 'GitHub sent a run log the console couldn’t read.');
      // GitHub links a next page even from the last one, for following a live run, so a full page is what says more
      // events are already waiting.
      const payload = Buffer.from(
        JSON.stringify({
          events: body.events,
          total: typeof body.total === 'number' ? body.total : undefined,
          more: body.events.length >= pageSize,
        }),
      );
      response.statusCode = 200;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.setHeader('cache-control', 'no-store');
      response.setHeader('x-content-type-options', 'nosniff');
      response.setHeader('content-length', payload.length);
      response.end(payload);
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof UpstreamError) return sendJson(response, error.status, error.message);
      const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
      sendJson(response, timedOut ? 504 : 502, timedOut ? 'GitHub took too long to return the run’s log.' : 'The local server couldn’t read the run’s log.');
    }
  };
}

type Middlewares = ViteDevServer['middlewares'];

/** Serves the agent session events route from the Vite dev and preview servers. */
export function agentSessions(): Plugin {
  const handle = createAgentSessions();
  const mount = (middlewares: Middlewares) => {
    middlewares.use((request, response, next) => {
      const url = request.url ?? '';
      if (!url.startsWith(`${AGENT_SESSIONS_PREFIX}/`) && url !== AGENT_SESSIONS_PREFIX) {
        next();
        return;
      }
      void handle(request, response);
    });
  };
  return {
    name: 'automation-console:agent-sessions',
    configureServer(server) {
      mount(server.middlewares);
    },
    configurePreviewServer(server) {
      mount(server.middlewares);
    },
  };
}
