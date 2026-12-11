import type {
  IngestionJobProgress,
  IngestWebFailureError,
  IngestWebResult,
} from "~/server/services";

export type RunState =
  | { kind: "idle" }
  | {
      kind: "running";
      jobId: string;
      startedAt: number;
      extractGraph: boolean;
      status: "queued" | "running";
      /** True when enqueue returned an existing in-flight job for the same request hash. */
      enqueueDeduped: boolean;
      queueAheadCount?: number;
      runAfterMs?: number;
      canceling?: boolean;
      /** Per-chunk lifecycle counts. Null until the artifact is created. */
      progress: IngestionJobProgress | null;
    }
  | { kind: "success"; result: Extract<IngestWebResult, { ok: true }> }
  | { kind: "error"; error: IngestWebFailureError };
