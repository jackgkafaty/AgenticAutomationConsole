import { describe, expect, it } from 'vitest';
import { GitHubApiError } from '../api/client';
import { rateLimitPause, reservePause } from './protectionPause';

describe('reservePause', () => {
  const now = Date.UTC(2026, 11, 7, 3, 0);
  const resetAt = now / 1000 + 1800;

  it('waits for the hourly reset below the reserve, and says how much of the token’s limit is left', () => {
    const pause = reservePause({ remaining: 229, limit: 5000, resetAt }, 250, now);
    expect(pause?.until).toBe(resetAt * 1000);
    expect(pause?.detail).toMatch(/229 of this token’s 5,?000 GitHub requests are left/);
  });

  it('doesn’t wait with the reserve left, or once the hour has reset', () => {
    expect(reservePause({ remaining: 250, limit: 5000, resetAt }, 250, now)).toBeNull();
    expect(reservePause({ remaining: 12, limit: 5000, resetAt }, 250, resetAt * 1000)).toBeNull();
  });
});

describe('rateLimitPause', () => {
  it('tells a used-up hourly limit apart from GitHub asking for fewer requests at once', () => {
    const usedUp = new GitHubApiError(403, new Headers({ 'x-ratelimit-remaining': '0' }), {
      message: 'API rate limit exceeded',
    });
    const slowDown = new GitHubApiError(403, new Headers({ 'x-ratelimit-remaining': '4100', 'retry-after': '60' }), {
      message: 'You have exceeded a secondary rate limit',
    });
    expect(rateLimitPause(usedUp, 0).summary).toContain('hourly limit used up');
    expect(rateLimitPause(slowDown, 0).summary).toContain('asked to slow down');
  });
});
