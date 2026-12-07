import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isAbortError } from '../api/client';
import { describeError } from '../api/errors';
import type { CallOptions } from '../api/github';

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
  /** Wakes every task slot waiting while paused. */
  resume: (() => void) | null;
  decide: ((proceed: boolean) => void) | null;
  /** Aborted by Stop. Cancels requests still waiting for their turn and rate-limit waits, never an in-flight write. */
  waits: AbortController;
  /** Aborted only when the page unmounts. */
  lifetime: AbortController;
}

/** How many creates, deletions, or runs go to GitHub at once. The client's point budget paces them within its limits. */
export const PARALLEL_TASKS = 6;

/**
 * Runs mutations with up to `concurrency` in flight. Pause, Stop, and a rejected request hold back the next task; a
 * write that's already on its way is never interrupted.
 */
export function useJobRunner({ concurrency = PARALLEL_TASKS }: { concurrency?: number } = {}) {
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

      let next = 0;
      let running = 0;
      let halt: string | undefined;
      let review: Promise<boolean> | null = null;
      const sleepers: (() => void)[] = [];
      c.resume = () => {
        for (const wake of sleepers.splice(0)) wake();
      };
      const halted = (reason: string) => {
        halt ??= reason;
        c.resume?.();
      };
      lifetime.addEventListener('abort', () => c.resume?.(), { once: true });

      // One rejection pauses every slot until the user decides, however many tasks are in flight.
      const openReview = (label: string, message: string) => {
        if (review) return;
        review = new Promise<boolean>((resolve) => {
          c.decide = resolve;
        });
        setState((previous) => ({ ...previous, phase: 'review', review: { label, message } }));
        void review.then((proceed) => {
          c.decide = null;
          review = null;
          c.reviewWaived = proceed;
          if (!proceed && !c.stop) halted('Stopped after GitHub rejected a request.');
          setState((previous) => ({ ...previous, phase: proceed ? 'running' : previous.phase, review: null }));
        });
      };

      /** Holds a slot while paused or awaiting a decision. False once no further task should start. */
      const ready = async (): Promise<boolean> => {
        for (;;) {
          if (c.stop || lifetime.aborted || halt !== undefined || next >= tasks.length) return false;
          if (review) {
            if (!(await review)) return false;
          } else if (c.pause) {
            if (running === 0) setState((previous) => ({ ...previous, phase: 'paused', pauseRequested: false }));
            await new Promise<void>((resolve) => sleepers.push(resolve));
          } else {
            return true;
          }
        }
      };

      const slot = async () => {
        while (await ready()) {
          const task = tasks[next];
          if (!task) return;
          next += 1;
          running += 1;
          patch(task.key, { status: 'running', detail: undefined });

          let result: TaskResult;
          try {
            // A rate limit is waited out, however long GitHub asks, instead of failing the repository. Stop ends the wait.
            result = await task.run({ signal: lifetime, waitSignal: c.waits.signal, onWait, rateLimitRetries: Infinity });
          } catch (error) {
            result = isAbortError(error)
              ? { status: 'skipped', detail: 'Stopped before this repository was processed.' }
              : { status: 'failed', detail: describeError(error) };
          }
          running -= 1;
          patch(task.key, {
            status: result.status,
            detail: result.detail,
            href: result.href ?? task.href,
            resultId: result.resultId,
          });

          if (result.halt === 'stop') {
            halted(result.detail ?? 'Stopped.');
            c.decide?.(false);
          } else if (result.halt === 'review' && !c.reviewWaived && !c.stop && next < tasks.length) {
            openReview(task.label, result.detail ?? '');
          }
        }
      };

      await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, tasks.length)) }, slot));
      c.resume = null;
      if (halt !== undefined) finish('stopped', halt);
      else if (next < tasks.length) finish('stopped', 'Stopped before all repositories were processed.');
      else finish('completed');
    },
    [concurrency],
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

  // A big run can take an hour or more. Keeping the screen awake keeps the computer from sleeping partway through. The
  // browser lets go of the lock whenever the page is hidden, so it's taken again when the page comes back.
  useEffect(() => {
    if (!isActive || !('wakeLock' in navigator)) return undefined;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const acquire = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(
        (sentinel) => {
          if (done) void sentinel.release();
          else lock = sentinel;
        },
        () => {
          // Not allowed here, such as in a background tab or under a battery saver; the run goes on regardless.
        },
      );
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, [isActive]);

  return { state, counts, isActive, concurrency, start, pause, resume, stop, continueAfterReview, reset };
}

export type JobRunner = ReturnType<typeof useJobRunner>;
