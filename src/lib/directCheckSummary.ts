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
 * The result of checking each repository, claiming only what happened: every eligible repository checked only when
 * each one was, and automations possibly missing only where a check failed or never ran.
 */
export function directCheckSummary(outcome: DirectCheckOutcome): { tone: 'success' | 'warning'; title: string; text: string } {
  const { total, checked, failed, firstFailure, stoppedBy, skipped, found } = outcome;
  const yours = `${plural(found, 'automation')} of yours`;
  if (stoppedBy !== null || checked < total) {
    return {
      tone: 'warning',
      title: 'Checking stopped early',
      text: `It stopped after ${checked.toLocaleString()} of ${plural(total, 'eligible repository', 'eligible repositories')}${stoppedBy ? `: ${stoppedBy}` : '.'} ${yours} found; ones in the rest may be missing. Reload list to try again.`,
    };
  }
  const ineligible =
    skipped > 0
      ? ` The other ${plural(skipped, 'repository', 'repositories')} aren’t eligible, because they’re public, archived, disabled, or read-only for you, so they weren’t checked.`
      : '';
  if (failed > 0) {
    return {
      tone: 'warning',
      title: `${plural(failed, 'repository', 'repositories')} couldn’t be checked`,
      text: `${yours} in the other eligible repositories. Automations in the ${failed === 1 ? 'one' : failed.toLocaleString()} that couldn’t be checked, even on a second try, may be missing; for example, ${firstFailure ?? 'one of them'} Reload list to try again.${ineligible}`,
    };
  }
  return {
    tone: 'success',
    title: `Checked all ${plural(total, 'eligible repository', 'eligible repositories')}`,
    text: `${yours}.${ineligible}`,
  };
}
