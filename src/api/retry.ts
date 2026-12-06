import { GitHubApiError, isAbortError, rateLimitDelay, sleep } from './client';

export { rateLimitDelay, sleep };

export interface RetryOptions {
  /** Aborting this signal cancels a pending wait. */
  signal?: AbortSignal;
  maxRetries?: number;
  /** Called with the wait deadline (epoch ms) before waiting, and with `null` afterwards. */
  onWait?: (until: number | null, reason: string) => void;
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
