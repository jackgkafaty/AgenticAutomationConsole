/**
 * Runs read-only checks with a small, fixed concurrency. Workers must turn their own failures into results;
 * only cancellation stops the scan.
 */
export async function scanWithConcurrency<T, R>(
  items: readonly T[],
  worker: (item: T) => Promise<R>,
  options: { concurrency: number; signal?: AbortSignal; onResult?: (item: T, result: R, completed: number) => void },
): Promise<void> {
  let nextIndex = 0;
  let completed = 0;
  const run = async () => {
    while (nextIndex < items.length) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const item = items[nextIndex] as T;
      nextIndex += 1;
      const result = await worker(item);
      completed += 1;
      options.onResult?.(item, result, completed);
    }
  };
  const workers = Array.from({ length: Math.min(options.concurrency, items.length) }, run);
  await Promise.all(workers);
}
