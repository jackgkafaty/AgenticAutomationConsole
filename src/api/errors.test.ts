import { describe, expect, it } from 'vitest';
import { clockTime } from '../lib/format';
import { GitHubApiError } from './client';
import { describeError } from './errors';

describe('describeError', () => {
  it('says when a token whose hourly requests are used up works again, and that other tools share the limit', () => {
    const resetAt = Date.UTC(2026, 11, 7, 3, 48) / 1000;
    const usedUp = new GitHubApiError(
      403,
      new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-limit': '5000', 'x-ratelimit-reset': String(resetAt) }),
      { message: 'API rate limit exceeded' },
    );
    const message = describeError(usedUp);
    expect(message).toMatch(/This token’s 5,?000 requests for the hour are used up/);
    expect(message).toContain(`until ${clockTime(resetAt * 1000)}`);
    expect(message).toContain('shared with everything signed in as you');

    const slowDown = new GitHubApiError(429, new Headers({ 'retry-after': '60' }), { message: 'secondary rate limit' });
    expect(describeError(slowDown)).toBe('GitHub asked for fewer requests at once. Wait 60 seconds, then try again.');
  });
});
