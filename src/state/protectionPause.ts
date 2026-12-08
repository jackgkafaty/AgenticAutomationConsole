import type { GitHubApiError } from '../api/client';
import type { ProtectedBranches } from '../api/github';
import { clockTime } from '../lib/format';

/** Why the branch protection check is waiting, and until when. */
export interface ProtectionPause {
  /** When checks go on, in epoch milliseconds. */
  until: number;
  /** A few words for the status bar, such as "paused until 9:48 PM (hourly limit)". */
  summary: string;
  /** The whole explanation. */
  detail: string;
  /** Waiting on purpose for something you're waiting for, rather than for a limit. */
  givingWay?: boolean;
}

type Quota = NonNullable<ProtectedBranches['quota']>;

const SHARED = 'Other tools signed in as you, such as GitHub CLI, use the same hourly limit.';

/**
 * While fewer than `reserve` of GitHub's hourly requests are left, the background check waits for the hour to reset and
 * keeps the rest for what you do. Null when it needn't wait.
 */
export function reservePause(quota: Quota | undefined, reserve: number, now: number): ProtectionPause | null {
  if (!quota || quota.remaining >= reserve) return null;
  const until = quota.resetAt * 1000;
  if (until <= now) return null;
  const left = quota.limit
    ? `${quota.remaining.toLocaleString()} of this token’s ${quota.limit.toLocaleString()} GitHub requests are left this hour`
    : `${quota.remaining.toLocaleString()} GitHub requests are left this hour`;
  return {
    until,
    summary: `paused until ${clockTime(until)} (hourly limit)`,
    detail: `Paused until ${clockTime(until)}, when GitHub’s hourly limit resets: ${left}, and the console keeps the last ${reserve.toLocaleString()} for what you do. ${SHARED} Repositories you open or select are still checked.`,
  };
}

/** GitHub refused a request for a rate limit, so every request waits until `until`. */
export function rateLimitPause(error: GitHubApiError, until: number): ProtectionPause {
  if (error.rateLimit.remaining === 0) {
    return {
      until,
      summary: `paused until ${clockTime(until)} (hourly limit used up)`,
      detail: `This token’s GitHub requests for the hour are used up, so GitHub refuses more until ${clockTime(until)}. ${SHARED} Checks go on by themselves then.`,
    };
  }
  return {
    until,
    summary: `paused until ${clockTime(until)} (GitHub asked to slow down)`,
    detail: `GitHub asked for fewer requests at once, so requests wait until ${clockTime(until)}. This can happen when another console tab or tool signed in as you is busy too. Checks go on by themselves then.`,
  };
}
