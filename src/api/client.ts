/** Same-origin path served by the loopback API companion (see server/githubProxy.ts). */
export const API_BASE = '/api/github';
/** Same-origin path where the companion asks Copilot for help (see server/copilotPrompt.ts). */
const COPILOT_BASE = '/api/copilot';
const AGENT_SESSIONS_BASE = '/api/agent-sessions';
const USER_AUTOMATIONS_BASE = '/api/user-automations';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export type QueryValue = string | number | boolean | undefined;

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
  signal?: AbortSignal;
  /** Cancels waiting for a turn to send, before anything reaches GitHub. Defaults to `signal`. */
  waitSignal?: AbortSignal;
  /** Its turn was already taken with `reserve`, so it goes out right away. */
  reserved?: boolean;
  /** An ETag from an earlier answer; GitHub then replies 304 Not Modified, with no body, when nothing changed. */
  ifNoneMatch?: string;
  /** A POST that only reads, such as a GraphQL query, which GitHub's secondary rate limit counts like a read. */
  readOnly?: boolean;
  /** A read nobody is waiting on right now, such as a scan of every repository. These share a few connections. */
  background?: boolean;
}

export interface ApiResponse<T> {
  data: T;
  status: number;
  headers: Headers;
}

export interface RateLimitInfo {
  remaining?: number;
  /** The token's hourly limit, such as 5,000 for a personal access token. */
  limit?: number;
  resetAt?: number;
  retryAfterSeconds?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberHeader(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name);
  if (raw === null || raw.trim() === '') return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function extractDetails(errors: unknown): string[] {
  if (!Array.isArray(errors)) return [];
  return errors
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (!isRecord(entry)) return '';
      if (typeof entry.message === 'string' && entry.message) return entry.message;
      return [entry.field, entry.code].filter((part) => typeof part === 'string' && part).join(' ');
    })
    .filter(Boolean);
}

function parseSsoUrl(header: string | null): string | undefined {
  const match = header ? /url=(\S+)/.exec(header) : null;
  const url = match?.[1];
  return url && url.startsWith('https://github.com/') ? url : undefined;
}

function scopeList(header: string | null): string[] | undefined {
  if (header === null) return undefined;
  return header
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean);
}

/** An error response from GitHub, or from the local companion when `fromCompanion` is true. */
export class GitHubApiError extends Error {
  readonly status: number;
  readonly fromCompanion: boolean;
  readonly requestId?: string;
  readonly details: string[];
  readonly ssoUrl?: string;
  readonly acceptedPermissions?: string;
  /** Classic and OAuth scopes GitHub would have accepted for this request, such as `admin:org`. */
  readonly acceptedOAuthScopes?: string[];
  /** The scopes the token has, or undefined for tokens without scopes. */
  readonly oauthScopes?: string[];
  readonly rateLimit: RateLimitInfo;

  constructor(status: number, headers: Headers, body: unknown) {
    const record = isRecord(body) ? body : {};
    const message = typeof record.message === 'string' && record.message ? record.message : `HTTP ${status}`;
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.fromCompanion = record.source === 'local-companion';
    this.requestId = headers.get('x-github-request-id') ?? undefined;
    this.details = extractDetails(record.errors);
    this.ssoUrl = parseSsoUrl(headers.get('x-github-sso'));
    this.acceptedPermissions = headers.get('x-accepted-github-permissions') ?? undefined;
    this.acceptedOAuthScopes = scopeList(headers.get('x-accepted-oauth-scopes'));
    this.oauthScopes = scopeList(headers.get('x-oauth-scopes'));
    this.rateLimit = {
      remaining: numberHeader(headers, 'x-ratelimit-remaining'),
      limit: numberHeader(headers, 'x-ratelimit-limit'),
      resetAt: numberHeader(headers, 'x-ratelimit-reset'),
      retryAfterSeconds: numberHeader(headers, 'retry-after'),
    };
  }

  get isRateLimited(): boolean {
    if (this.status === 429) return true;
    if (this.status !== 403) return false;
    return (
      this.rateLimit.remaining === 0 ||
      this.rateLimit.retryAfterSeconds !== undefined ||
      /rate limit/i.test(this.message)
    );
  }
}

/** The browser could not reach the local companion, so the request outcome is unknown. */
export class CompanionUnavailableError extends Error {
  constructor(message = 'Could not reach the app’s local server.') {
    super(message);
    this.name = 'CompanionUnavailableError';
  }
}

/** GitHub answered with a shape this app does not understand. */
export class UnexpectedResponseError extends Error {
  constructor(what: string) {
    super(`GitHub returned an unexpected response for ${what}.`);
    this.name = 'UnexpectedResponseError';
  }
}

export function isAbortError(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && error.name === 'AbortError';
}

/** Stops before a request that would change something once the run is stopped. Waits only notice Stop while waiting. */
export function throwIfStopped(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

const MAX_BACKOFF_MS = 15 * 60_000;

/** Follows GitHub's guidance: honor retry-after, then the reset time, then back off exponentially from a minute. */
export function rateLimitDelay(error: GitHubApiError, attempt: number, now = Date.now()): number {
  const { retryAfterSeconds, remaining, resetAt } = error.rateLimit;
  if (retryAfterSeconds !== undefined) return retryAfterSeconds * 1000;
  if (remaining === 0 && resetAt !== undefined) return Math.max(resetAt * 1000 - now, 0) + 1000;
  return Math.min(60_000 * 2 ** attempt, MAX_BACKOFF_MS);
}

/** True when a request may have reached GitHub but its result is unknown. */
export function isOutcomeUncertain(error: unknown): boolean {
  if (error instanceof CompanionUnavailableError) return true;
  return error instanceof GitHubApiError && error.status >= 500;
}

function buildUrl(path: string, query: Record<string, QueryValue> | undefined): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const search = params.toString();
  return `${API_BASE}${path}${search ? `?${search}` : ''}`;
}

function parseBody(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 300) };
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * GitHub's secondary rate limit allows 900 REST points a minute, where a read costs 1 point and a write 5. Requests
 * share a budget of 12 points a second that can burst to 180, so no minute goes over 900: a small batch of parallel
 * writes runs at full speed, and a big one settles at a pace GitHub accepts.
 */
const POINTS_PER_SECOND = 12;
const BURST_POINTS = 180;
const WRITE_POINTS = 5;
const MS_PER_POINT = 1000 / POINTS_PER_SECOND;
const BURST_MS = BURST_POINTS * MS_PER_POINT;

/** Reads cost a point each, so this is also the steady number of reads per second. */
export const MAX_REQUESTS_PER_SECOND = POINTS_PER_SECOND;

/**
 * Browsers open at most six connections to one server, and every request goes to the local one. Background reads
 * share four of them, so what the user is doing, such as following a run, never waits behind a long scan.
 */
export const BACKGROUND_CONNECTIONS = 4;

/** Renews this sign-in's token shortly before it expires, for an OAuth App that issues expiring tokens. */
export interface TokenRenewal {
  refreshToken: string;
  /** When the current token stops working, in epoch milliseconds. */
  expiresAt: number;
  renew: (refreshToken: string) => Promise<{ token: string; refreshToken?: string; expiresIn?: number }>;
}

/** How long before a token expires the next request renews it. */
const RENEW_BEFORE_MS = 5 * 60_000;
/** After a renewal fails for a reason that can pass, such as a dropped connection, how long until the next try. */
const RENEWAL_RETRY_MS = 30_000;

/** Calls GitHub through the local companion. The token lives only in this object's private field. */
export class GitHubClient {
  #token: string;
  #renewal: TokenRenewal | null = null;
  #renewing: Promise<void> | null = null;
  #renewAfter = 0;
  /** When the point budget is used up to, in epoch milliseconds (the generic cell rate algorithm). */
  #budgetUsedUntil = 0;
  /** Set when GitHub reports a rate limit, so every request waits, not only the one that hit it. */
  #pausedUntil = 0;
  readonly #pauseListeners = new Set<(until: number, error: GitHubApiError) => void>();
  #backgroundInFlight = 0;
  readonly #backgroundQueue: (() => void)[] = [];

  constructor(token: string) {
    this.#token = token;
  }

  /**
   * Calls `listener` whenever a rate limit pauses every request, with when they resume (epoch ms) and GitHub's answer,
   * so views can say why nothing is moving. Returns a function that stops listening.
   */
  onRateLimitPause(listener: (until: number, error: GitHubApiError) => void): () => void {
    this.#pauseListeners.add(listener);
    return () => {
      this.#pauseListeners.delete(listener);
    };
  }

  async #throttle(method: HttpMethod, signal?: AbortSignal): Promise<void> {
    const now = Date.now();
    this.#budgetUsedUntil = Math.max(this.#budgetUsedUntil, now) + (method === 'GET' ? 1 : WRITE_POINTS) * MS_PER_POINT;
    const start = Math.max(now, this.#pausedUntil, this.#budgetUsedUntil - BURST_MS);
    if (start > now) await sleep(start - now, signal);
    // A rate limit reported while this request waited holds it too.
    while (this.#pausedUntil > Date.now()) await sleep(this.#pausedUntil - Date.now(), signal);
  }

  /** Waits until a background read may use one of the connections set aside for them. */
  #backgroundTurn(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
    if (this.#backgroundInFlight < BACKGROUND_CONNECTIONS) {
      this.#backgroundInFlight += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const take = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const index = this.#backgroundQueue.indexOf(take);
        if (index >= 0) this.#backgroundQueue.splice(index, 1);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      this.#backgroundQueue.push(take);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Hands a finished background read's connection to the next one waiting. */
  #endBackgroundTurn() {
    const next = this.#backgroundQueue.shift();
    if (next) next();
    else this.#backgroundInFlight -= 1;
  }

  /**
   * Keeps an expiring token fresh: the first request within five minutes of expiry renews it, once for every request
   * waiting on it, and all later requests use the new token. Renewing replaces the old token and refresh token, so
   * nothing else may hold them. Requests never fail because of renewal: they go out with the current token, and once
   * GitHub rejects that, the usual handling of a rejected token applies, such as stopping a bulk run.
   */
  renewWith(renewal: TokenRenewal): void {
    this.#renewal = renewal;
  }

  async #freshToken(): Promise<void> {
    const renewal = this.#renewal;
    const now = Date.now();
    if (!renewal || now < renewal.expiresAt - RENEW_BEFORE_MS || now < this.#renewAfter) return;
    this.#renewing ??= (async () => {
      try {
        const next = await renewal.renew(renewal.refreshToken);
        this.#token = next.token;
        this.#renewal =
          next.refreshToken && next.expiresIn
            ? { ...renewal, refreshToken: next.refreshToken, expiresAt: Date.now() + next.expiresIn * 1000 }
            : null;
      } catch (error) {
        if (error instanceof GitHubApiError && error.status >= 400 && error.status < 500 && !error.isRateLimited) {
          // GitHub refused the refresh token, and always will, so renewal stops.
          this.#renewal = null;
        } else {
          this.#renewAfter = Date.now() + RENEWAL_RETRY_MS;
        }
      } finally {
        this.#renewing = null;
      }
    })();
    await this.#renewing;
  }

  #pauseAfterRateLimit(error: GitHubApiError) {
    this.#pausedUntil = Math.max(this.#pausedUntil, Date.now() + rateLimitDelay(error, 0));
    // Pick up again at the steady pace rather than with a fresh burst.
    this.#budgetUsedUntil = Math.max(this.#budgetUsedUntil, this.#pausedUntil + BURST_MS);
    for (const listener of this.#pauseListeners) listener(this.#pausedUntil, error);
  }

  /**
   * Waits for and takes the turns of several requests at once, so they can then be sent back to back with
   * `reserved: true` and no wait can come between them, such as between reading a list and writing it back.
   */
  async reserve(methods: readonly HttpMethod[], signal?: AbortSignal): Promise<void> {
    for (const method of methods) await this.#throttle(method, signal);
  }

  /**
   * Asks Copilot for something through the local companion, with this token. It isn't a GitHub REST request, so it
   * isn't paced or counted against the REST rate limit; Copilot charges AI credits instead.
   */
  async copilot<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    return this.#local<T>(`${COPILOT_BASE}${path}`, 'POST', body, signal);
  }

  /**
   * Reads a run's agent session through the local companion, which asks the Copilot API with this token. Like
   * `copilot`, it isn't a GitHub REST request, so it isn't paced or counted against the REST rate limit.
   */
  async agentSessions<T>(path: string, signal?: AbortSignal): Promise<T> {
    return this.#local<T>(`${AGENT_SESSIONS_BASE}${path}`, 'GET', undefined, signal);
  }

  /**
   * Every automation the signed-in user created, as the local companion reads them from GitHub, many pages at once.
   * Each page goes to `onPage` as it arrives, in any order; this resolves with the number of pages once all are in.
   * GitHub can take minutes a page for someone with thousands of automations, so the stream holds one of the
   * connections kept for background reads, leaving the rest of the app free. A rate limit GitHub reports pauses every
   * request, as anywhere else.
   */
  async userAutomations(
    type: string | undefined,
    onPage: (page: number, automations: unknown) => void,
    signal?: AbortSignal,
  ): Promise<number> {
    await this.#backgroundTurn(signal);
    try {
      while (this.#pausedUntil > Date.now()) await sleep(this.#pausedUntil - Date.now(), signal);
      await this.#freshToken();
      let response: Response;
      try {
        response = await fetch(`${USER_AUTOMATIONS_BASE}${type ? `?type=${encodeURIComponent(type)}` : ''}`, {
          headers: { Accept: 'application/x-ndjson', Authorization: `Bearer ${this.#token}`, 'X-Automation-Console': '1' },
          signal,
          cache: 'no-store',
          credentials: 'same-origin',
          referrerPolicy: 'no-referrer',
        });
      } catch (error) {
        if (isAbortError(error) || signal?.aborted) throw error;
        throw new CompanionUnavailableError();
      }
      if (!response.ok || !response.body) throw new GitHubApiError(response.status, response.headers, parseBody(await response.text()));
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffered = '';
      for (;;) {
        let chunk: ReadableStreamReadResult<string>;
        try {
          chunk = await reader.read();
        } catch (error) {
          if (isAbortError(error) || signal?.aborted) throw error;
          throw new CompanionUnavailableError();
        }
        if (chunk.done) break;
        buffered += chunk.value;
        for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
          const event = parseBody(buffered.slice(0, end));
          buffered = buffered.slice(end + 1);
          if (!isRecord(event)) continue;
          if (typeof event.page === 'number') onPage(event.page, event.automations);
          else if (event.done === true && typeof event.pages === 'number') return event.pages;
          else if (isRecord(event.error)) {
            const { status, headers, body } = event.error;
            const error = new GitHubApiError(
              typeof status === 'number' ? status : 502,
              new Headers(isRecord(headers) ? (headers as Record<string, string>) : {}),
              body,
            );
            if (error.isRateLimited && !error.fromCompanion) this.#pauseAfterRateLimit(error);
            throw error;
          }
        }
      }
      // The list ended without saying it was complete: the local server or the connection went away.
      throw new CompanionUnavailableError();
    } finally {
      this.#endBackgroundTurn();
    }
  }

  async #local<T>(url: string, method: 'GET' | 'POST', body: unknown, signal?: AbortSignal): Promise<T> {
    await this.#freshToken();
    let response: Response;
    let text: string;
    try {
      response = await fetch(url, {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${this.#token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          'X-Automation-Console': '1',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
        cache: 'no-store',
        credentials: 'same-origin',
        referrerPolicy: 'no-referrer',
      });
      text = await response.text();
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) throw error;
      throw new CompanionUnavailableError();
    }
    const data = parseBody(text);
    if (!response.ok) throw new GitHubApiError(response.status, response.headers, data);
    return data as T;
  }

  async request<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    if (!options.background) return this.#send<T>(method, path, options);
    await this.#backgroundTurn(options.waitSignal ?? options.signal);
    try {
      return await this.#send<T>(method, path, options);
    } finally {
      this.#endBackgroundTurn();
    }
  }

  async #send<T>(method: HttpMethod, path: string, options: RequestOptions): Promise<ApiResponse<T>> {
    if (!options.reserved) await this.#throttle(options.readOnly ? 'GET' : method, options.waitSignal ?? options.signal);
    await this.#freshToken();
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${this.#token}`,
      'X-Automation-Console': '1',
    };
    let body: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    if (options.ifNoneMatch) headers['If-None-Match'] = options.ifNoneMatch;

    let response: Response;
    let text: string;
    try {
      response = await fetch(buildUrl(path, options.query), {
        method,
        headers,
        body,
        signal: options.signal,
        cache: 'no-store',
        credentials: 'same-origin',
        referrerPolicy: 'no-referrer',
      });
      text = await response.text();
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted) throw error;
      throw new CompanionUnavailableError();
    }

    const data = parseBody(text);
    if (response.status === 304 && options.ifNoneMatch) {
      return { data: undefined as T, status: response.status, headers: response.headers };
    }
    if (!response.ok) {
      const error = new GitHubApiError(response.status, response.headers, data);
      if (error.isRateLimited && !error.fromCompanion) this.#pauseAfterRateLimit(error);
      throw error;
    }
    return { data: data as T, status: response.status, headers: response.headers };
  }
}
