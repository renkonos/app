import { match } from "@onrails/pattern";
import type { IngestionJobResult } from "~/server/services";
import type { RunState } from "./types";

export type ToRunStateInput = {
  enqueueError: Error | null;
  enqueuePending: boolean;
  enqueueSubmittedAt: number;
  /** extractGraph requested by the in-flight enqueue (pre-job placeholder). */
  pendingExtractGraph: boolean;
  jobResult: IngestionJobResult | null;
  jobError: Error | null;
  enqueueDeduped: boolean;
  canceling: boolean;
};

export function toRunState(input: ToRunStateInput): RunState {
  const failure = input.enqueueError ?? input.jobError;
  if (failure) {
    return {
      kind: "error",
      error: {
        code: "ingest_failed",
        message: failure.message,
        retryable: true,
      },
    };
  }

  if (!input.jobResult) {
    return input.enqueuePending
      ? {
          kind: "running",
          jobId: "pending",
          startedAt: input.enqueueSubmittedAt || Date.now(),
          extractGraph: input.pendingExtractGraph,
          status: "queued",
          enqueueDeduped: input.enqueueDeduped,
          canceling: input.canceling,
          progress: null,
        }
      : { kind: "idle" };
  }

  return (
    match(input.jobResult)
      .returnType<RunState>()
      .with({ kind: "succeeded" }, (job) => ({
        kind: "success",
        result: job.result,
      }))
      .withEither({ kind: "failed" }, { kind: "canceled" }, (job) => ({
        kind: "error",
        error: job.error,
      }))
      .withEither({ kind: "queued" }, { kind: "running" }, (job) => ({
        kind: "running",
        jobId: job.jobId,
        startedAt: job.startedAtMs ?? job.createdAtMs,
        extractGraph: job.extractGraph,
        status: job.kind,
        enqueueDeduped: input.enqueueDeduped,
        queueAheadCount: job.queueAheadCount,
        runAfterMs: job.runAfterMs,
        canceling: input.canceling,
        progress: job.progress,
      }))
      // Expander (git) jobs only flow through the batch rail, never the
      // single-run panel; treat as idle here defensively.
      .with({ kind: "expanded" }, () => ({ kind: "idle" }) as RunState)
      // A server that emits a job kind this (possibly stale) client build
      // doesn't know about must not white-screen the page — fall back to
      // idle instead of throwing a non-exhaustive match at render time.
      .otherwise(() => ({ kind: "idle" }) as RunState)
  );
}
