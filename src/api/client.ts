/** Same-origin path served by the loopback API companion (see server/githubProxy.ts). */
export const API_BASE = '/api/github';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';
export type QueryValue = string | number | boolean | undefined;

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
  signal?: AbortSignal;
}

export interface ApiResponse<T> {
  data: T;
  status: number;
  headers: Headers;
}

export interface RateLimitInfo {
  remaining?: number;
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

/** An error response from GitHub, or from the local companion when `fromCompanion` is true. */
export class GitHubApiError extends Error {
  readonly status: number;
  readonly fromCompanion: boolean;
  readonly requestId?: string;
  readonly details: string[];
  readonly ssoUrl?: string;
  readonly acceptedPermissions?: string;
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
    this.rateLimit = {
      remaining: numberHeader(headers, 'x-ratelimit-remaining'),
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
  constructor(message = 'Could not reach the local API companion.') {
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
 * GitHub's secondary limit allows about 900 REST points per minute (a read costs 1, a write 5). Spacing request
 * starts to 12 per second keeps parallel checks fast while leaving headroom under that limit.
 */
export const MAX_REQUESTS_PER_SECOND = 12;

/** Calls GitHub through the local companion. The token lives only in this object's private field. */
export class GitHubClient {
  readonly #token: string;
  #nextSlot = 0;

  constructor(token: string) {
    this.#token = token;
  }

  async #throttle(signal?: AbortSignal): Promise<void> {
    const now = Date.now();
    const start = Math.max(now, this.#nextSlot);
    this.#nextSlot = start + 1000 / MAX_REQUESTS_PER_SECOND;
    if (start > now) await sleep(start - now, signal);
  }

  async request<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    await this.#throttle(options.signal);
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
    if (!response.ok) throw new GitHubApiError(response.status, response.headers, data);
    return { data: data as T, status: response.status, headers: response.headers };
  }
}
