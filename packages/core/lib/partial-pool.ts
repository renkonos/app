import {
  err,
  fromSafePromise,
  isErr,
  ok,
  okAsync,
  type Result,
  type ResultAsync,
} from "@onrails/result";

export type PartialPoolRun<T> = {
  /** Items the pool ran to completion — includes both successes and `Err`s. */
  processed: number;
  aborted: number;
  failures: ReadonlyArray<{ item: T; error: Error }>;
};

type PartialPoolOptions = {
  signal?: AbortSignal;
};

type StepAsync<T> = (item: T) => ResultAsync<void, Error>;

export function normalizeConcurrency(
  requested: number | undefined,
  fallback: number,
  queueSize: number,
): number {
  const raw =
    requested !== undefined && Number.isFinite(requested)
      ? requested
      : fallback;
  const normalized = Math.floor(raw);
  return Math.max(1, Math.min(normalized, queueSize));
}

/**
 * Bounded worker pool over `items`. Per-item `Err` values are collected;
 * the outer `ResultAsync` stays `Ok` unless the pool itself defects.
 */
export function runPartialPool<T>(
  items: readonly T[],
  limit: number,
  fn: StepAsync<T>,
  options: PartialPoolOptions = {},
): ResultAsync<PartialPoolRun<T>, never> {
  if (items.length === 0) {
    return okAsync({ processed: 0, aborted: 0, failures: [] });
  }

  const queue = items.slice();
  const failures: Array<{ item: T; error: Error }> = [];
  let processed = 0;
  let nextIndex = 0;
  const workerCount = Math.min(limit, queue.length);
  const { signal } = options;

  const worker = async (): Promise<void> => {
    while (nextIndex < queue.length) {
      if (signal?.aborted) return;
      const index = nextIndex;
      nextIndex += 1;
      const item = queue[index];
      if (item === undefined) return;

      const step = await fn(item);
      processed += 1;
      if (isErr(step)) {
        failures.push({ item, error: step.error });
      }
    }
  };

  return fromSafePromise(
    Promise.all(Array.from({ length: workerCount }, () => worker())),
  ).map(() => ({
    processed,
    aborted: Math.max(0, queue.length - nextIndex),
    failures,
  }));
}

export type PartialPoolFailSummary = {
  completed: number;
  aborted: number;
};

/** Maps collected per-item failures to a single `Err` (extraction runner). */
export function failIfPartialPoolErrors<T>(
  run: PartialPoolRun<T>,
  label: string,
): Result<PartialPoolFailSummary, Error> {
  if (run.failures.length === 0) {
    // No failures, so processed === succeeded; the summary's `completed`
    // accurately means "completed successfully".
    return ok({ completed: run.processed, aborted: run.aborted });
  }
  const first = run.failures[0]?.error.message ?? "unknown";
  return err(
    new Error(`${run.failures.length} ${label}(s) failed; first: ${first}`),
  );
}
