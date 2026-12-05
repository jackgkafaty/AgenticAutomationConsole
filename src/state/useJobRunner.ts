import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isAbortError } from '../api/client';
import { describeError } from '../api/errors';
import type { CallOptions } from '../api/github';
import { sleep } from '../api/retry';

export type JobStatus = 'pending' | 'running' | 'succeeded' | 'skipped' | 'failed' | 'uncertain';
export type FinalStatus = Exclude<JobStatus, 'pending' | 'running'>;

export interface JobItem {
  key: string;
  label: string;
  /** What the task changes when it isn't obvious from the label, such as the automation's name. */
  subject?: string;
  status: JobStatus;
  detail?: string;
  href?: string;
  resultId?: string;
}

export interface TaskResult {
  status: FinalStatus;
  detail?: string;
  href?: string;
  resultId?: string;
  /** `stop` ends the run (for example, a revoked token); `review` pauses until the user decides. */
  halt?: 'stop' | 'review';
}

export interface JobTask {
  key: string;
  label: string;
  subject?: string;
  href?: string;
  run: (call: CallOptions) => Promise<TaskResult>;
}

export type RunPhase = 'idle' | 'running' | 'paused' | 'review' | 'completed' | 'stopped';

export interface RunState {
  phase: RunPhase;
  items: JobItem[];
  currentKey?: string;
  pauseRequested: boolean;
  stopRequested: boolean;
  wait: { until: number; reason: string } | null;
  review: { label: string; message: string } | null;
  haltReason?: string;
  startedAt?: number;
  finishedAt?: number;
}

export type RunCounts = Record<JobStatus, number> & { total: number; processed: number };

const INITIAL: RunState = {
  phase: 'idle',
  items: [],
  pauseRequested: false,
  stopRequested: false,
  wait: null,
  review: null,
};

interface Control {
  pause: boolean;
  stop: boolean;
  /** Set once the user chooses to continue past a rejected request, so similar rejections don't pause again. */
  reviewWaived: boolean;
  resume: (() => void) | null;
  decide: ((proceed: boolean) => void) | null;
  /** Aborted by Stop. Cancels spacing and rate-limit waits, never an in-flight write. */
  waits: AbortController;
  /** Aborted only when the page unmounts. */
  lifetime: AbortController;
}

/**
 * Runs mutations one at a time with at least `minIntervalMs` between requests, as GitHub recommends for writes.
 * Pause and Stop take effect between repositories so no write is interrupted midway.
 */
export function useJobRunner(minIntervalMs = 1000) {
  const [state, setState] = useState<RunState>(INITIAL);
  const control = useRef<Control>({
    pause: false,
    stop: false,
    reviewWaived: false,
    resume: null,
    decide: null,
    waits: new AbortController(),
    lifetime: new AbortController(),
  });

  useEffect(() => {
    const lifetime = new AbortController();
    control.current.lifetime = lifetime;
    return () => lifetime.abort();
  }, []);

  const start = useCallback(
    async (tasks: JobTask[]) => {
      const c = control.current;
      c.pause = false;
      c.stop = false;
      c.reviewWaived = false;
      c.waits = new AbortController();
      const lifetime = c.lifetime.signal;
      setState({
        ...INITIAL,
        phase: 'running',
        items: tasks.map((task) => ({ key: task.key, label: task.label, subject: task.subject, status: 'pending', href: task.href })),
        startedAt: Date.now(),
      });

      const patch = (key: string, update: Partial<JobItem>) =>
        setState((previous) => ({
          ...previous,
          items: previous.items.map((item) => (item.key === key ? { ...item, ...update } : item)),
        }));
      const finish = (phase: 'completed' | 'stopped', reason?: string) =>
        setState((previous) => ({
          ...previous,
          phase,
          currentKey: undefined,
          wait: null,
          review: null,
          pauseRequested: false,
          stopRequested: false,
          haltReason: reason,
          finishedAt: Date.now(),
          items: previous.items.map((item) =>
            item.status === 'pending' ? { ...item, status: 'skipped', detail: 'Not attempted — the run was stopped.' } : item,
          ),
        }));
      const onWait = (until: number | null, reason: string) =>
        setState((previous) => ({ ...previous, wait: until ? { until, reason } : null }));

      let lastStart = 0;
      for (let index = 0; index < tasks.length; index += 1) {
        const task = tasks[index] as JobTask;
        try {
          await sleep(lastStart + minIntervalMs - Date.now(), c.waits.signal);
        } catch {
          finish('stopped', 'Stopped before all repositories were processed.');
          return;
        }
        if (c.pause && !c.stop) {
          setState((previous) => ({ ...previous, phase: 'paused', currentKey: undefined, pauseRequested: false }));
          await new Promise<void>((resolve) => {
            c.resume = resolve;
          });
          c.resume = null;
        }
        if (c.stop || lifetime.aborted) {
          finish('stopped', 'Stopped before all repositories were processed.');
          return;
        }

        lastStart = Date.now();
        setState((previous) => ({ ...previous, phase: 'running', currentKey: task.key }));
        patch(task.key, { status: 'running', detail: undefined });

        let result: TaskResult;
        try {
          result = await task.run({ signal: lifetime, waitSignal: c.waits.signal, onWait });
        } catch (error) {
          result = isAbortError(error)
            ? { status: 'skipped', detail: 'Stopped before this repository was processed.' }
            : { status: 'failed', detail: describeError(error) };
        }
        patch(task.key, {
          status: result.status,
          detail: result.detail,
          href: result.href ?? task.href,
          resultId: result.resultId,
        });

        if (result.halt === 'stop') {
          finish('stopped', result.detail);
          return;
        }
        if (result.halt === 'review' && !c.reviewWaived && index < tasks.length - 1 && !c.stop) {
          setState((previous) => ({
            ...previous,
            phase: 'review',
            currentKey: undefined,
            review: { label: task.label, message: result.detail ?? '' },
          }));
          const proceed = await new Promise<boolean>((resolve) => {
            c.decide = resolve;
          });
          c.decide = null;
          c.reviewWaived = proceed;
          setState((previous) => ({ ...previous, phase: 'running', review: null }));
          if (!proceed) {
            finish('stopped', 'Stopped after GitHub rejected a request.');
            return;
          }
        }
      }
      finish('completed');
    },
    [minIntervalMs],
  );

  const pause = useCallback(() => {
    control.current.pause = true;
    setState((previous) => (previous.phase === 'running' ? { ...previous, pauseRequested: true } : previous));
  }, []);

  const resume = useCallback(() => {
    control.current.pause = false;
    control.current.resume?.();
    setState((previous) => ({ ...previous, phase: previous.phase === 'paused' ? 'running' : previous.phase, pauseRequested: false }));
  }, []);

  const stop = useCallback(() => {
    const c = control.current;
    c.stop = true;
    c.waits.abort();
    c.resume?.();
    c.decide?.(false);
    setState((previous) => ({ ...previous, stopRequested: true }));
  }, []);

  const continueAfterReview = useCallback(() => control.current.decide?.(true), []);
  const reset = useCallback(() => setState(INITIAL), []);

  const counts = useMemo(() => {
    const result: RunCounts = {
      total: state.items.length,
      processed: 0,
      pending: 0,
      running: 0,
      succeeded: 0,
      skipped: 0,
      failed: 0,
      uncertain: 0,
    };
    for (const item of state.items) result[item.status] += 1;
    result.processed = result.succeeded + result.skipped + result.failed + result.uncertain;
    return result;
  }, [state.items]);

  const isActive = state.phase === 'running' || state.phase === 'paused' || state.phase === 'review';
  return { state, counts, isActive, start, pause, resume, stop, continueAfterReview, reset };
}

export type JobRunner = ReturnType<typeof useJobRunner>;
