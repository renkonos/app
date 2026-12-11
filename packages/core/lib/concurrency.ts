/**
 * Map over items with a bounded number of in-flight tasks, preserving input
 * order. Use instead of `Promise.all(items.map(...))` when each task makes an
 * external call (LLM/HTTP/DB), so a large batch can't open an unbounded number
 * of connections at once. The pool size is clamped to `[1, items.length]`.
 *
 * When `signal` aborts, workers stop claiming new indices; in-flight tasks
 * finish. Then rejects with {@link ConcurrencyAbortedError} so callers can
 * flush journals and exit — completed work is already on disk if the mapper
 * appended as it went.
 */

export class ConcurrencyAbortedError extends Error {
  override readonly name = "ConcurrencyAbortedError";
  constructor(message = "mapWithConcurrency aborted") {
    super(message);
  }
}

export type MapWithConcurrencyOptions = {
  signal?: AbortSignal;
};

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  options: MapWithConcurrencyOptions = {},
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const { signal } = options;

  const worker = async (): Promise<void> => {
    while (true) {
      if (signal?.aborted) return;
      const i = next;
      next += 1;
      if (i >= items.length) return;
      results[i] = await fn(items[i] as T, i);
    }
  };

  const poolSize = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: poolSize }, () => worker()));

  if (signal?.aborted) {
    throw new ConcurrencyAbortedError();
  }
  return results;
}

/** Splits `items` into consecutive slices of at most `size` (the last may be short). */
export const toBatches = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );
