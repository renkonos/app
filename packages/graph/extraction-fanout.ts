import type { ResultAsync } from "@onrails/result";
import {
  type Chunk,
  normalizeConcurrency,
  type PartialPoolRun,
  runPartialPool,
} from "@renkonos/core";
import { sweepCoOccurrencesDetached } from "./co-occurrence";

export const DEFAULT_EXTRACTION_CONCURRENCY = 4;

export type ExtractionPoolOptions = {
  /**
   * When true, re-extract chunks that already landed. Default false —
   * idempotent re-runs skip chunks marked `extracted` / `needs_review`.
   */
  force?: boolean;
  concurrency?: number;
  signal?: AbortSignal;
};

/**
 * The one chunk fan-out for graph extraction: filter already-extracted
 * chunks (unless forced), pool the per-chunk extraction, then fire the
 * detached derived-data sweeps once any chunk landed. Both the ingest
 * path (failures → warnings) and re-extraction (fail-on-partial) build
 * their policy on the returned run.
 */
export function runExtractionPool(
  chunks: Chunk[],
  workspaceId: string,
  extract: (chunk: Chunk) => ResultAsync<void, Error>,
  options: ExtractionPoolOptions = {},
): ResultAsync<PartialPoolRun<Chunk>, Error> {
  const todo = options.force
    ? chunks
    : chunks.filter(
        (c) =>
          c.extractionStatus !== "extracted" &&
          c.extractionStatus !== "needs_review",
      );
  return runPartialPool(
    todo,
    normalizeConcurrency(
      options.concurrency,
      DEFAULT_EXTRACTION_CONCURRENCY,
      todo.length,
    ),
    extract,
    { signal: options.signal },
  ).map((run) => {
    // Derived-data maintenance (co-occurrence + weight decay) rides the
    // extraction trigger; detached — see the sweep's failure contract.
    if (run.processed > run.failures.length) {
      sweepCoOccurrencesDetached(workspaceId);
    }
    return run;
  });
}
