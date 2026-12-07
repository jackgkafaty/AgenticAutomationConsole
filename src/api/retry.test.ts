import { describe, expect, it } from 'vitest';
import { GitHubApiError, rateLimitDelay } from './client';
import { withRateLimitRetry } from './retry';

const rateLimited = () => new GitHubApiError(429, new Headers({ 'retry-after': '0' }), { message: 'rate limited' });

/** Fails with a rate limit this many times, then succeeds. */
function limitedFor(times: number) {
  let calls = 0;
  const operation = async () => {
    calls += 1;
    if (calls <= times) throw rateLimited();
    return 'created';
  };
  return { operation, calls: () => calls };
}

describe('withRateLimitRetry', () => {
  it('gives up after three waits by default, but a bulk job keeps waiting until GitHub accepts', async () => {
    const quick = limitedFor(5);
    await expect(withRateLimitRetry(quick.operation)).rejects.toBeInstanceOf(GitHubApiError);
    expect(quick.calls()).toBe(4);

    const bulk = limitedFor(5);
    await expect(withRateLimitRetry(bulk.operation, { maxRetries: Infinity })).resolves.toBe('created');
    expect(bulk.calls()).toBe(6);
  });

  it('backs off from a minute and never waits more than 15 minutes when GitHub gives no hint', () => {
    const noHint = new GitHubApiError(403, new Headers(), { message: 'You have exceeded a secondary rate limit' });
    expect(rateLimitDelay(noHint, 0)).toBe(60_000);
    expect(rateLimitDelay(noHint, 10)).toBe(15 * 60_000);
  });
});
