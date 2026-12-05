import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';

export const API_PREFIX = '/api/github';
export const CLIENT_HEADER = 'x-automation-console';
export const GITHUB_API_ORIGIN = 'https://api.github.com';
export const GITHUB_API_VERSION = '2026-03-10';

const USER_AGENT = 'agentic-automation-console';
const MAX_BODY_BYTES = 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
const AUTHORIZATION = /^(?:Bearer|token) [A-Za-z0-9_.-]{1,512}$/;
const QUERY_VALUE = /^[A-Za-z0-9_.-]{1,128}$/;
const RESERVED_AUTOMATION_PATHS = new Set(['available-tools', 'available-triggers']);

/** Response headers the browser needs for pagination, rate limits, and actionable errors. */
const FORWARDED_HEADERS = [
  'content-type',
  'link',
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

// A hosted copy of the app (such as GitHub Pages) reads these headers cross-origin, so they must be exposed.
const EXPOSED_HEADERS = FORWARDED_HEADERS.filter((name) => name !== 'content-type').join(', ');
const CORS_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'];
const CORS_HEADERS = ['accept', 'authorization', 'content-type', CLIENT_HEADER];

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type Segment = string | ((value: string) => boolean);

interface Route {
  methods: readonly Method[];
  segments: readonly Segment[];
  query?: readonly string[];
}

const account = (value: string) => /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(value);
const repository = (value: string) => /^[A-Za-z0-9._-]{1,100}$/.test(value) && value !== '.' && value !== '..';
const automationId = (value: string) =>
  /^[A-Za-z0-9_-]{1,128}$/.test(value) && !RESERVED_AUTOMATION_PATHS.has(value);

const LIST_QUERY = ['per_page', 'page', 'before', 'after'];

/** Every GitHub API route the app may call. Anything else is rejected before leaving this machine. */
const ROUTES: readonly Route[] = [
  { methods: ['GET'], segments: ['user'] },
  { methods: ['GET'], segments: ['orgs', account] },
  { methods: ['GET'], segments: ['orgs', account, 'repos'], query: [...LIST_QUERY, 'type', 'sort', 'direction'] },
  { methods: ['GET'], segments: ['orgs', account, 'copilot', 'model-policies'] },
  { methods: ['GET'], segments: ['agents', 'automations'], query: [...LIST_QUERY, 'type'] },
  {
    methods: ['GET', 'POST'],
    segments: ['agents', 'repos', account, repository, 'automations'],
    query: [...LIST_QUERY, 'type'],
  },
  { methods: ['GET'], segments: ['agents', 'repos', account, repository, 'automations', 'available-tools'] },
  { methods: ['GET'], segments: ['agents', 'repos', account, repository, 'automations', 'available-triggers'] },
  {
    methods: ['GET', 'PATCH', 'DELETE'],
    segments: ['agents', 'repos', account, repository, 'automations', automationId],
  },
];

export type ProxyDecision =
  | { ok: true; method: Method; path: string; search: string }
  | { ok: false; status: number; message: string };

function deny(status: number, message: string): ProxyDecision {
  return { ok: false, status, message };
}

function matchesRoute(route: Route, segments: string[]): boolean {
  return (
    route.segments.length === segments.length &&
    route.segments.every((segment, index) => {
      const value = segments[index] ?? '';
      return typeof segment === 'string' ? segment === value : segment(value);
    })
  );
}

/** Maps a local `/api/github/...` request onto an allowlisted GitHub API path and query. */
export function resolveTarget(method: string | undefined, url: string | undefined): ProxyDecision {
  let parsed: URL;
  try {
    parsed = new URL(url ?? '', 'http://localhost');
  } catch {
    return deny(400, 'Malformed request URL.');
  }
  // URL parsing resolves dot segments, so validate the normalized path that will actually be forwarded.
  if (!parsed.pathname.startsWith(`${API_PREFIX}/`)) return deny(404, 'Unknown API route.');
  const path = parsed.pathname.slice(API_PREFIX.length);
  const segments = path.split('/').slice(1);
  const route = ROUTES.find((candidate) => matchesRoute(candidate, segments));
  if (!route) return deny(404, 'This GitHub API route is not available through the local companion.');

  const verb = (method ?? '').toUpperCase() as Method;
  if (!route.methods.includes(verb)) return deny(405, `${verb || 'This method'} is not allowed for this route.`);

  const query = new URLSearchParams();
  for (const [key, value] of parsed.searchParams) {
    const allowed = verb === 'GET' && route.query?.includes(key) && QUERY_VALUE.test(value) && !query.has(key);
    if (!allowed) return deny(400, `Query parameter "${key}" is not allowed for this route.`);
    query.append(key, value);
  }
  const search = query.size > 0 ? `?${query.toString()}` : '';
  return { ok: true, method: verb, path, search };
}

function isLoopbackHost(host: string): boolean {
  const match = /^(\[[^\]]+\]|[^:]+)(?::\d{1,5})?$/.exec(host);
  return match !== null && LOOPBACK_HOSTNAMES.has((match[1] ?? '').toLowerCase());
}

/**
 * Origins of hosted copies of the app, such as GitHub Pages, that may call this computer's companion: the package's
 * `homepage` plus any comma-separated origins in `AAC_ALLOWED_ORIGINS`.
 */
export function hostedOrigins(homepage: string | undefined, extra: string | undefined): string[] {
  const origins = new Set<string>();
  for (const value of [homepage, ...(extra ?? '').split(',')]) {
    const candidate = value?.trim();
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' || url.protocol === 'http:') origins.add(url.origin);
    } catch {
      // Ignore values that aren't URLs.
    }
  }
  return [...origins];
}

/**
 * Rejects requests that did not come from this app: its own page on a loopback origin, or an allowed hosted copy. The
 * host must always be this computer, which also defeats DNS rebinding.
 */
export function guardRequest(headers: IncomingHttpHeaders, allowedOrigins: readonly string[] = []): string | null {
  const host = headers.host;
  if (!host || !isLoopbackHost(host)) return 'Requests must be addressed to this computer.';
  const hosted = headers.origin !== undefined && allowedOrigins.includes(headers.origin);
  if (headers.origin !== undefined && headers.origin !== `http://${host}` && !hosted) {
    return 'Cross-origin requests are not allowed.';
  }
  const fetchSite = headers['sec-fetch-site'];
  if (!hosted && fetchSite !== undefined && fetchSite !== 'same-origin') return 'Cross-site requests are not allowed.';
  if (headers[CLIENT_HEADER] !== '1') return 'Requests must come from the Agentic Automation Console.';
  return null;
}

type BodyResult = { ok: true; body: string } | { ok: false; status: number; message: string };

async function readJsonBody(request: IncomingMessage): Promise<BodyResult> {
  const contentType = request.headers['content-type'] ?? '';
  if (!/^application\/json\s*(?:;|$)/i.test(contentType)) {
    return { ok: false, status: 415, message: 'Request bodies must be JSON.' };
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_BODY_BYTES) return { ok: false, status: 413, message: 'Request body is too large.' };
    chunks.push(buffer);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return { ok: false, status: 400, message: 'Request body must be valid JSON.' };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, status: 400, message: 'Request body must be a JSON object.' };
  }
  return { ok: true, body: JSON.stringify(value) };
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

async function forward(
  fetchImpl: FetchLike,
  target: Extract<ProxyDecision, { ok: true }>,
  authorization: string,
  body: string | undefined,
): Promise<Response> {
  let url = `${GITHUB_API_ORIGIN}${target.path}${target.search}`;
  for (let redirects = 0; ; redirects += 1) {
    const response = await fetchImpl(url, {
      method: target.method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: authorization,
        'User-Agent': USER_AGENT,
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const location = response.headers.get('location');
    // Only reads follow redirects, and only within api.github.com so the token never leaves GitHub's API host.
    if (target.method !== 'GET' || !REDIRECT_STATUSES.has(response.status) || !location || redirects >= MAX_REDIRECTS) {
      return response;
    }
    const next = new URL(location, url);
    if (next.origin !== GITHUB_API_ORIGIN) return response;
    await response.body?.cancel();
    url = next.href;
  }
}

function sendJson(response: ServerResponse, status: number, message: string): void {
  const payload = Buffer.from(JSON.stringify({ message, source: 'local-companion' }));
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('content-length', payload.length);
  response.end(payload);
}

async function relay(upstream: Response, response: ServerResponse): Promise<void> {
  const payload = Buffer.from(await upstream.arrayBuffer());
  response.statusCode = upstream.status;
  for (const name of FORWARDED_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) response.setHeader(name, value);
  }
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('content-length', payload.length);
  response.end(payload);
}

/** Answers a hosted copy's CORS preflight, including Chrome's private network access check. */
function answerPreflight(request: IncomingMessage, response: ServerResponse, hosted: boolean): void {
  const host = request.headers.host;
  const method = String(request.headers['access-control-request-method'] ?? '').toUpperCase();
  const requested = String(request.headers['access-control-request-headers'] ?? '')
    .toLowerCase()
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  if (!hosted || !host || !isLoopbackHost(host) || !CORS_METHODS.includes(method) || requested.some((name) => !CORS_HEADERS.includes(name))) {
    sendJson(response, 403, 'Cross-origin requests are not allowed.');
    return;
  }
  response.statusCode = 204;
  response.setHeader('access-control-allow-methods', CORS_METHODS.join(', '));
  response.setHeader('access-control-allow-headers', CORS_HEADERS.join(', '));
  response.setHeader('access-control-max-age', '600');
  if (request.headers['access-control-request-private-network'] === 'true') {
    response.setHeader('access-control-allow-private-network', 'true');
  }
  response.setHeader(
    'vary',
    'Origin, Access-Control-Request-Method, Access-Control-Request-Headers, Access-Control-Request-Private-Network',
  );
  response.end();
}

/**
 * Creates the request handler. `fetchImpl` is injectable so tests never reach the network. `allowedOrigins` lists
 * hosted copies of the app that may call the companion cross-origin.
 */
export function createGitHubProxy(fetchImpl: FetchLike = fetch, allowedOrigins: readonly string[] = []) {
  return async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const origin = request.headers.origin;
    const hosted = origin !== undefined && allowedOrigins.includes(origin);
    if (hosted) {
      response.setHeader('access-control-allow-origin', origin);
      response.setHeader('access-control-expose-headers', EXPOSED_HEADERS);
      response.setHeader('vary', 'Origin');
    }
    if (request.method === 'OPTIONS') {
      answerPreflight(request, response, hosted);
      return;
    }

    try {
      const guardError = guardRequest(request.headers, allowedOrigins);
      if (guardError) return sendJson(response, 403, guardError);

      const target = resolveTarget(request.method, request.url);
      if (!target.ok) return sendJson(response, target.status, target.message);

      const authorization = request.headers.authorization;
      if (!authorization || !AUTHORIZATION.test(authorization)) {
        return sendJson(response, 401, 'A GitHub token is required.');
      }

      let body: string | undefined;
      if (target.method === 'POST' || target.method === 'PATCH') {
        const parsed = await readJsonBody(request);
        if (!parsed.ok) return sendJson(response, parsed.status, parsed.message);
        body = parsed.body;
      }

      const upstream = await forward(fetchImpl, target, authorization, body);
      if (target.method !== 'GET') {
        console.info(`[automation-console] ${target.method} ${target.path} → ${upstream.status}`);
      }
      await relay(upstream, response);
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      sendJson(
        response,
        timedOut ? 504 : 502,
        timedOut ? 'GitHub did not respond in time.' : 'The local companion could not reach GitHub.',
      );
    }
  };
}

type Middlewares = ViteDevServer['middlewares'];

/**
 * Serves the GitHub API companion from the Vite dev and preview servers. `allowedOrigins` lets hosted copies of the app
 * (such as GitHub Pages) use it too.
 */
export function githubApiProxy(options: { allowedOrigins?: readonly string[] } = {}): Plugin {
  const handle = createGitHubProxy(fetch, options.allowedOrigins);
  const mount = (middlewares: Middlewares) => {
    middlewares.use((request, response, next) => {
      const url = request.url ?? '';
      if (url !== API_PREFIX && !url.startsWith(`${API_PREFIX}/`) && !url.startsWith(`${API_PREFIX}?`)) {
        next();
        return;
      }
      void handle(request, response);
    });
  };
  return {
    name: 'automation-console:github-api',
    configureServer(server) {
      mount(server.middlewares);
    },
    configurePreviewServer(server) {
      mount(server.middlewares);
    },
  };
}
