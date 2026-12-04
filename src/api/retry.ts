import { GitHubApiError, isAbortError } from './client';

export interface RetryOptions {
  /** Aborting this signal cancels a pending wait. */
  signal?: AbortSignal;
  maxRetries?: number;
  /** Called with the wait deadline (epoch ms) before waiting, and with `null` afterwards. */
  onWait?: (until: number | null, reason: string) => void;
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

/** Follows GitHub's guidance: honor retry-after, then the reset time, then back off exponentially from a minute. */
export function rateLimitDelay(error: GitHubApiError, attempt: number, now = Date.now()): number {
  const { retryAfterSeconds, remaining, resetAt } = error.rateLimit;
  if (retryAfterSeconds !== undefined) return retryAfterSeconds * 1000;
  if (remaining === 0 && resetAt !== undefined) return Math.max(resetAt * 1000 - now, 0) + 1000;
  return 60_000 * 2 ** attempt;
}

/** Retries an operation only when GitHub reports a primary or secondary rate limit. */
export async function withRateLimitRetry<T>(operation: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (isAbortError(error) || !(error instanceof GitHubApiError) || !error.isRateLimited || attempt >= maxRetries) {
        throw error;
      }
      const delay = rateLimitDelay(error, attempt);
      options.onWait?.(Date.now() + delay, 'GitHub rate limit reached. Waiting before retrying.');
      try {
        await sleep(delay, options.signal);
      } finally {
        options.onWait?.(null, '');
      }
    }
  }
}
