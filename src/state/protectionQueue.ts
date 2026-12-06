/** Whether a repository has a protected branch, from a classic branch protection rule or a ruleset. */
export type ProtectionStatus = 'checking' | 'yes' | 'no' | 'unknown';
export type ProtectionAnswer = Exclude<ProtectionStatus, 'checking'>;

export function isAnswered(status: ProtectionStatus | undefined): status is ProtectionAnswer {
  return status !== undefined && status !== 'checking';
}

interface ProtectionQueueOptions<T> {
  keyOf: (item: T) => number;
  check: (item: T) => Promise<'yes' | 'no'>;
  /** Called whenever a status changes. */
  onChange: () => void;
  concurrency?: number;
  /**
   * How long items nobody asked for first should wait before their next check, in milliseconds, such as while GitHub's
   * hourly quota is nearly spent. Items asked for first are never held.
   */
  holdBackground?: () => number;
}

// A held worker looks again this often, so items asked for first aren't kept waiting.
const HOLD_STEP_MS = 1000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Checks each item once, a few at a time, and remembers the answer. Callers claim the items they need, and a check still
 * waiting its turn is dropped only when no caller claims it any more, so one view moving on never strands another.
 */
export class ProtectionQueue<T> {
  private readonly known = new Map<number, ProtectionStatus>();
  private readonly claims = new Map<number, number>();
  /** How many callers asked for each item first, such as rows on screen; these are never held. */
  private readonly firstClaims = new Map<number, number>();
  private readonly listeners = new Set<(key: number) => void>();
  private waiting: T[] = [];
  private active = 0;
  private readonly options: ProtectionQueueOptions<T>;

  constructor(options: ProtectionQueueOptions<T>) {
    this.options = options;
  }

  status(key: number): ProtectionStatus | undefined {
    return this.known.get(key);
  }

  snapshot(): ReadonlyMap<number, ProtectionStatus> {
    return new Map(this.known);
  }

  /**
   * Checks the items not checked yet. With `first`, they go to the front of the line, ahead of items others are
   * waiting for, such as rows on screen ahead of a background check. Returns a function that gives up this claim.
   */
  ensure(items: readonly T[], { first = false }: { first?: boolean } = {}): () => void {
    const claimed: number[] = [];
    const ahead = new Set<number>();
    let added = false;
    for (const item of items) {
      const key = this.options.keyOf(item);
      const status = this.known.get(key);
      if (isAnswered(status)) continue;
      if (status === undefined) {
        this.known.set(key, 'checking');
        this.waiting.push(item);
        added = true;
      }
      if (first) {
        ahead.add(key);
        this.firstClaims.set(key, (this.firstClaims.get(key) ?? 0) + 1);
      }
      this.claims.set(key, (this.claims.get(key) ?? 0) + 1);
      claimed.push(key);
    }
    if (ahead.size > 0) {
      // In the order asked for, such as the rows from top to bottom.
      const waitingByKey = new Map(this.waiting.map((item) => [this.options.keyOf(item), item]));
      const front: T[] = [];
      for (const item of items) {
        const key = this.options.keyOf(item);
        const queued = waitingByKey.get(key);
        if (queued === undefined || !ahead.has(key)) continue;
        front.push(queued);
        waitingByKey.delete(key);
      }
      const moved = new Set(front.map((item) => this.options.keyOf(item)));
      this.waiting = [...front, ...this.waiting.filter((item) => !moved.has(this.options.keyOf(item)))];
    }
    if (added) {
      this.options.onChange();
      this.startWorkers();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.release(claimed, first);
    };
  }

  /**
   * Checks these items again, ahead of everything else, even ones already answered: for when someone asks for fresh
   * answers. An item being checked right now isn't asked twice; its answer is on the way. Returns a release function,
   * like `ensure`.
   */
  recheck(items: readonly T[]): () => void {
    for (const item of items) {
      const key = this.options.keyOf(item);
      if (isAnswered(this.known.get(key))) this.known.delete(key);
    }
    return this.ensure(items, { first: true });
  }

  /** Waits until every item has an answer, checking any not checked yet. Aborting gives up this caller's claim. */
  settle(items: readonly T[], signal: AbortSignal): Promise<ReadonlyMap<number, ProtectionAnswer>> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const pending = new Set<number>();
      for (const item of items) {
        const key = this.options.keyOf(item);
        if (!isAnswered(this.known.get(key))) pending.add(key);
      }
      if (pending.size === 0) {
        resolve(this.answers(items));
        return;
      }
      const release = this.ensure(items);
      const stop = () => {
        this.listeners.delete(onAnswer);
        signal.removeEventListener('abort', onAbort);
        release();
      };
      const onAnswer = (key: number) => {
        if (!pending.delete(key) || pending.size > 0) return;
        stop();
        resolve(this.answers(items));
      };
      const onAbort = () => {
        stop();
        reject(signal.reason);
      };
      this.listeners.add(onAnswer);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private answers(items: readonly T[]): ReadonlyMap<number, ProtectionAnswer> {
    const answers = new Map<number, ProtectionAnswer>();
    for (const item of items) {
      const key = this.options.keyOf(item);
      const status = this.known.get(key);
      if (isAnswered(status)) answers.set(key, status);
    }
    return answers;
  }

  private release(keys: readonly number[], first: boolean) {
    const unclaimed = new Set<number>();
    for (const key of keys) {
      if (first) {
        const firstLeft = (this.firstClaims.get(key) ?? 0) - 1;
        if (firstLeft > 0) this.firstClaims.set(key, firstLeft);
        else this.firstClaims.delete(key);
      }
      const left = (this.claims.get(key) ?? 0) - 1;
      if (left > 0) {
        this.claims.set(key, left);
      } else {
        this.claims.delete(key);
        unclaimed.add(key);
      }
    }
    if (unclaimed.size === 0) return;
    const before = this.waiting.length;
    this.waiting = this.waiting.filter((item) => {
      const key = this.options.keyOf(item);
      if (!unclaimed.has(key)) return true;
      this.known.delete(key);
      return false;
    });
    if (this.waiting.length !== before) this.options.onChange();
  }

  private startWorkers() {
    const concurrency = this.options.concurrency ?? 6;
    while (this.active < concurrency && this.waiting.length > 0) {
      this.active += 1;
      void this.work();
    }
  }

  // Each worker takes items until none are waiting, from the front of the line, where items asked for first go. While
  // background work is held, it takes only items asked for first. Only waiting items can be dropped, so an answer always
  // lands.
  private async work() {
    while (this.waiting.length > 0) {
      let index = 0;
      const hold = this.options.holdBackground?.() ?? 0;
      if (hold > 0) {
        index = this.waiting.findIndex((item) => this.firstClaims.has(this.options.keyOf(item)));
        if (index < 0) {
          await pause(Math.min(hold, HOLD_STEP_MS));
          continue;
        }
      }
      const [item] = this.waiting.splice(index, 1) as [T];
      const key = this.options.keyOf(item);
      let answer: ProtectionAnswer;
      try {
        answer = await this.options.check(item);
      } catch {
        answer = 'unknown';
      }
      this.answer(key, answer);
    }
    this.active -= 1;
  }

  private answer(key: number, answer: ProtectionAnswer) {
    this.known.set(key, answer);
    for (const listener of this.listeners) listener(key);
    this.options.onChange();
  }
}
