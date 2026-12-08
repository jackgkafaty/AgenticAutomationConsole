import { describe, expect, it } from 'vitest';
import { ProtectionQueue } from './protectionQueue';

/** A queue that checks one item at a time and answers only when the test says so. */
function controlledQueue(extra: { holdBackground?: () => number; yieldBackground?: () => number } = {}) {
  const answers = new Map<number, (answer: 'yes' | 'no') => void>();
  const checked: number[] = [];
  const queue = new ProtectionQueue<number>({
    keyOf: (key) => key,
    check: (key) =>
      new Promise((resolve) => {
        checked.push(key);
        answers.set(key, resolve);
      }),
    onChange: () => {},
    concurrency: 1,
    ...extra,
  });
  const answer = async (key: number, value: 'yes' | 'no') => {
    // The worker starts the next check after the previous answer lands.
    for (let tries = 0; !answers.has(key) && tries < 20; tries += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    answers.get(key)?.(value);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { queue, checked, answer };
}

describe('ProtectionQueue', () => {
  it('never checks an answered item again, however many views ask for it', async () => {
    const { queue, checked, answer } = controlledQueue();
    queue.ensure([1, 2]);
    await answer(1, 'yes');
    await answer(2, 'no');
    queue.ensure([1, 2], { first: true });
    queue.ensure([2, 1]);

    expect(checked).toEqual([1, 2]);
  });

  it('checks answered items again when asked to recheck, even after an older claim is released', async () => {
    const { queue, checked, answer } = controlledQueue();
    const releaseBackground = queue.ensure([1, 2]);
    await answer(1, 'no');
    await answer(2, 'no');

    queue.recheck([2]);
    releaseBackground();

    expect(queue.status(2)).toBe('checking');
    await answer(2, 'yes');
    expect(checked).toEqual([1, 2, 2]);
    expect([queue.status(1), queue.status(2)]).toEqual(['no', 'yes']);
  });

  it('keeps a waiting check that another view still claims', async () => {
    const { queue, checked, answer } = controlledQueue();
    const releasePage = queue.ensure([1, 2, 3]);
    queue.ensure([2, 3]);
    releasePage();

    expect(queue.status(2)).toBe('checking');
    await answer(1, 'yes');
    await answer(2, 'no');
    await answer(3, 'yes');
    expect(checked).toEqual([1, 2, 3]);
    expect([queue.status(2), queue.status(3)]).toEqual(['no', 'yes']);
  });

  it('drops waiting checks no view claims, but lets a started check finish', async () => {
    const { queue, checked, answer } = controlledQueue();
    queue.ensure([1, 2, 3])();

    expect(queue.status(2)).toBeUndefined();
    await answer(1, 'yes');
    expect(queue.status(1)).toBe('yes');
    expect(checked).toEqual([1]);
  });

  it('moves items asked for first ahead of the rest of the line', async () => {
    const { queue, checked, answer } = controlledQueue();
    queue.ensure([1, 2, 3, 4]);
    queue.ensure([4, 3], { first: true });

    await answer(1, 'no');
    await answer(4, 'no');
    await answer(3, 'no');
    await answer(2, 'no');
    expect(checked).toEqual([1, 4, 3, 2]);
  });

  it('holds background checks while asked to, but still checks items asked for first', async () => {
    let held = true;
    const { queue, checked, answer } = controlledQueue({ holdBackground: () => (held ? 5 : 0) });
    queue.ensure([1, 2]);
    queue.ensure([3], { first: true });
    await answer(3, 'yes');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(checked).toEqual([3]);

    held = false;
    await answer(1, 'no');
    await answer(2, 'no');
    expect(checked).toEqual([3, 1, 2]);
  });

  it('gives way to something else without stalling items asked for first or waited on', async () => {
    let yielding = true;
    let held = false;
    const { queue, checked, answer } = controlledQueue({
      yieldBackground: () => (yielding ? 5 : 0),
      holdBackground: () => (held ? 5 : 0),
    });
    queue.ensure([1, 2, 3]);
    const exported = queue.settle([2], new AbortController().signal);
    queue.ensure([4], { first: true });
    await answer(4, 'yes');
    await answer(2, 'no');
    await expect(exported).resolves.toEqual(new Map([[2, 'no']]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(checked).toEqual([4, 2]);

    // The hourly reserve is stricter: only items asked for first go, even ones waited on.
    held = true;
    const waited = queue.settle([5], new AbortController().signal);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(checked).toEqual([4, 2]);

    held = false;
    yielding = false;
    await answer(1, 'no');
    await answer(3, 'no');
    await answer(5, 'yes');
    await expect(waited).resolves.toEqual(new Map([[5, 'yes']]));
    expect(checked).toEqual([4, 2, 1, 3, 5]);
  });

  it('settles from answers already on the way, and gives up its claim when aborted', async () => {
    const { queue, checked, answer } = controlledQueue();
    const releaseBackground = queue.ensure([1, 2, 3]);
    const exported = queue.settle([1, 2], new AbortController().signal);
    await answer(1, 'yes');
    await answer(2, 'no');
    await expect(exported).resolves.toEqual(
      new Map([
        [1, 'yes'],
        [2, 'no'],
      ]),
    );

    releaseBackground();
    const controller = new AbortController();
    const abandoned = queue.settle([4, 5], controller.signal);
    controller.abort();
    await expect(abandoned).rejects.toMatchObject({ name: 'AbortError' });
    expect([queue.status(4), queue.status(5)]).toEqual([undefined, undefined]);
    expect(checked).toEqual([1, 2, 3]);
  });
});
