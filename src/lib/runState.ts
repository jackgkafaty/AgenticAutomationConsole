import type { Tone } from '../components/ui/Feedback';
import { CLOUD_AGENT_MODELS, findModel } from './models';

/** Runs GitHub may still be working on. */
const ACTIVE = new Set(['queued', 'in_progress', 'waiting_for_user']);

const LABELS: Record<string, string> = {
  queued: 'Queued',
  in_progress: 'Running',
  waiting_for_user: 'Waiting for input',
  completed: 'Completed',
  idle: 'Finished',
  failed: 'Failed',
  timed_out: 'Timed out',
  cancelled: 'Cancelled',
};

const TONES: Record<string, Tone> = {
  queued: 'accent',
  in_progress: 'accent',
  waiting_for_user: 'warning',
  completed: 'success',
  idle: 'success',
  failed: 'danger',
  timed_out: 'danger',
};

export const isRunActive = (state: string | undefined): boolean => state !== undefined && ACTIVE.has(state);
export const runStateLabel = (state: string): string => LABELS[state] ?? state.replace(/_/g, ' ');
export const runStateTone = (state: string): Tone => TONES[state] ?? 'neutral';

const started = (run: { created_at: string }) => Date.parse(run.created_at) || 0;

/** An automation's runs, newest first. GitHub lists them by when they last changed instead. */
export function byNewest<T extends { created_at: string }>(runs: readonly T[]): T[] {
  return [...runs].sort((a, b) => started(b) - started(a));
}

/** The run to show for an automation: the newest one still going, or else the newest. */
export function latestRun<T extends { state: string; created_at: string }>(runs: readonly T[]): T | undefined {
  const newest = byNewest(runs);
  return newest.find((run) => isRunActive(run.state)) ?? newest[0];
}

/** A session's model as the model picker names it. Agent sessions report it as `<agent>:<model ID>`. */
export function runModelName(model: string | undefined): string | undefined {
  if (!model) return undefined;
  const id = model.slice(model.lastIndexOf(':') + 1);
  return findModel(CLOUD_AGENT_MODELS, id)?.name ?? id;
}
