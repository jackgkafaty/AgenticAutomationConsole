import { useCallback, useEffect, useRef, useState } from 'react';
import { BACKGROUND_CONNECTIONS, isAbortError } from '../api/client';
import { describeError } from '../api/errors';
import type { CallOptions } from '../api/github';
import type { Repository } from '../api/types';
import { scanWithConcurrency } from '../lib/scan';

/**
 * Parallel per-repository checks: as many as the client lets background reads have in flight. Its request throttle
 * keeps the overall rate within GitHub's limits.
 */
const FULL_CHECK_CONCURRENCY = BACKGROUND_CONNECTIONS;

/** A finished check: the quick pass, or every repository checked. */
export interface ReadyCheck<Row> {
  status: 'ready';
  mode: 'quick' | 'full';
  rows: Row[];
  note?: string;
}

export type CheckState<Row> =
  | { status: 'idle' }
  /** `rows`: what a quick pass that reports as it goes has found so far. `startedAt`: when it began, in epoch ms. */
  | { status: 'quick'; rows: Row[]; startedAt: number }
  | ReadyCheck<Row>
  | {
      status: 'full';
      rows: Row[];
      /** What Stop goes back to: the results from before, when there were any. */
      back: ReadyCheck<Row> | null;
      completed: number;
      total: number;
      waiting: boolean;
    }
  /** `rows`: what was found before it stopped, to show, never to act on. */
  | { status: 'error'; message: string; rows: Row[] };

export type RepoCheck<Row> = (repo: Repository, call: CallOptions) => Promise<Row>;

const byRepoName = <Row extends { repo: Repository }>(a: Row, b: Row) => a.repo.full_name.localeCompare(b.repo.full_name);

function restart(ref: { current: AbortController | null }): AbortSignal {
  ref.current?.abort();
  const next = new AbortController();
  ref.current = next;
  return next.signal;
}

/**
 * Review-step checks in two speeds: a quick org-wide pass (a handful of requests), and an optional full pass that
 * checks every repository individually, in parallel.
 */
export function useRepoCheck<Row extends { repo: Repository }>() {
  const [state, setState] = useState<CheckState<Row>>({ status: 'idle' });
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  /** Checks every repository. `before`, what Stop goes back to, is a quick pass's rows or earlier results. */
  const runFull = useCallback(async (targets: Repository[], check: RepoCheck<Row>, before: Row[] | ReadyCheck<Row> | null, note?: string) => {
    const signal = restart(controller);
    const rows: Row[] = [];
    const back: ReadyCheck<Row> | null = Array.isArray(before) ? { status: 'ready', mode: 'quick', rows: before } : before;
    setState({ status: 'full', rows: [], back, completed: 0, total: targets.length, waiting: false });
    try {
      await scanWithConcurrency(
        targets,
        (repo) =>
          check(repo, {
            signal,
            background: true,
            onWait: (until) =>
              setState((previous) => (previous.status === 'full' ? { ...previous, waiting: until !== null } : previous)),
          }),
        {
          concurrency: FULL_CHECK_CONCURRENCY,
          signal,
          onResult: (_repo, row, completed) => {
            rows.push(row);
            setState((previous) => (previous.status === 'full' ? { ...previous, rows: [...rows], completed } : previous));
          },
        },
      );
      setState({ status: 'ready', mode: 'full', rows: [...rows].sort(byRepoName), note });
    } catch (error) {
      if (!isAbortError(error)) setState({ status: 'error', message: describeError(error), rows: [...rows].sort(byRepoName) });
    }
  }, []);

  /**
   * Runs the quick pass, which can report what it has found so far through `progress`. With a fallback, a quick pass
   * GitHub can't serve for this token falls back to checking each repository; without one, it reports the error so the
   * person can choose.
   */
  const runQuick = useCallback(
    async (
      quick: (signal: AbortSignal, progress: (rows: Row[]) => void) => Promise<Row[]>,
      fallback?: { targets: Repository[]; check: RepoCheck<Row> },
    ) => {
      const signal = restart(controller);
      const startedAt = Date.now();
      let found: Row[] = [];
      setState({ status: 'quick', rows: [], startedAt });
      const progress = (rows: Row[]) => {
        if (signal.aborted) return;
        found = [...rows].sort(byRepoName);
        setState({ status: 'quick', rows: found, startedAt });
      };
      try {
        const rows = await quick(signal, progress);
        if (!signal.aborted) setState({ status: 'ready', mode: 'quick', rows: [...rows].sort(byRepoName) });
      } catch (error) {
        if (isAbortError(error) || signal.aborted) return;
        if (!fallback) {
          setState({ status: 'error', message: describeError(error), rows: found });
          return;
        }
        await runFull(
          fallback.targets,
          fallback.check,
          null,
          `The quick check isn’t available for this token (${describeError(error)}), so each repository was checked.`,
        );
      }
    },
    [runFull],
  );

  /** Stops a full check and goes back to the results from before it, when there were any. */
  const stopFull = useCallback(() => {
    controller.current?.abort();
    // A check that finished as Stop was pressed keeps its results.
    setState((previous) => (previous.status === 'full' ? (previous.back ?? { status: 'idle' }) : previous));
  }, []);

  const reset = useCallback(() => {
    controller.current?.abort();
    setState({ status: 'idle' });
  }, []);

  const rows = state.status === 'ready' || state.status === 'full' ? state.rows : [];
  return { state, rows, runQuick, runFull, stopFull, reset };
}
