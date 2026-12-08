import { plural } from './format';

/** How checking each eligible repository went, once it ended. */
export interface DirectCheckOutcome {
  /** Eligible repositories, the ones checked. */
  total: number;
  /** Repositories whose check finished, including ones that couldn't be checked even on a second try. */
  checked: number;
  failed: number;
  /** The first repository that couldn't be checked, as `octo/repo: why`. */
  firstFailure: string | null;
  /** Why checking stopped before the end, such as GitHub rejecting the token. */
  stoppedBy: string | null;
  /** Repositories that aren't eligible, so weren't checked. */
  skipped: number;
  /** Your automations listed. */
  found: number;
}

/**
 * What checking each repository found, in a few sentences that claim only what happened: every eligible repository
 * checked only when each one was, and automations possibly missing only where a check failed or never ran.
 */
export function directCheckSummary(outcome: DirectCheckOutcome): { tone: 'info' | 'warning'; text: string } {
  const { total, checked, failed, firstFailure, stoppedBy, skipped, found } = outcome;
  const yours = `${plural(found, 'automation')} of yours`;
  if (stoppedBy !== null || checked < total) {
    return {
      tone: 'warning',
      text: `So eligible repositories were checked directly instead, but checking stopped after ${checked.toLocaleString()} of ${total.toLocaleString()}${stoppedBy ? `: ${stoppedBy}` : '.'} ${yours} found so far; ones in the rest may be missing. Refresh to try again.`,
    };
  }
  const ineligible =
    skipped > 0
      ? ` The other ${skipped.toLocaleString()} aren’t eligible, because they’re public, archived, disabled, or read-only for you, so they weren’t checked.`
      : '';
  if (failed > 0) {
    return {
      tone: 'warning',
      text: `So the ${plural(total, 'eligible repository', 'eligible repositories')} were checked directly: ${yours}, but ${failed.toLocaleString()} couldn’t be checked, even on a second try, so automations there may be missing. For example, ${firstFailure ?? 'one of them'}${ineligible}`,
    };
  }
  return {
    tone: 'info',
    text: `So all ${plural(total, 'eligible repository', 'eligible repositories')} were checked directly: ${yours}.${ineligible}`,
  };
}
