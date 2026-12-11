import {
  hasPendingChildren,
  type IngestionJobChildCounts,
} from "@renkonos/core";
import { useQueries } from "@tanstack/react-query";
import type {
  ArtifactStats,
  BatchIngestItemResult,
  IngestionJobProgress,
  IngestionJobResult,
} from "~/server/services";
import { ingestionJobQueryOptions } from "./ingestion-job-query";

export type BatchRowStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "canceled"
  | "error";

export type BatchRow = {
  url: string;
  jobId: string | null;
  deduped: boolean;
  status: BatchRowStatus;
  artifactId?: string;
  message?: string;
  /** Per-chunk progress for an in-flight job — drives the expandable detail. */
  progress?: IngestionJobProgress | null;
  extractGraph?: boolean;
  startedAtMs?: number | null;
  /** Final counts for a succeeded job. */
  stats?: ArtifactStats;
  /** Wall-clock run time for a succeeded job. */
  durationMs?: number;
  /** Approximate DB footprint for a succeeded job. */
  storageBytes?: number;
  /**
   * Live fan-out counts for an expander row (zip/folder/git). Present only
   * for those rows; drives both the row's own status and its contribution
   * to the batch aggregate.
   */
  children?: IngestionJobChildCounts;
};

export type BatchAggregate = {
  total: number;
  done: number;
  succeeded: number;
  failed: number;
  running: number;
};

export type BatchJobStatuses = { rows: BatchRow[]; aggregate: BatchAggregate };

/** Poll each enqueued job until terminal, then derive per-row + aggregate state. */
export function useBatchJobStatuses(
  workspaceId: string,
  results: BatchIngestItemResult[] | null,
): BatchJobStatuses {
  const okRows = (results ?? []).filter((row) => row.ok);
  const queries = useQueries({
    queries: okRows.map((row) =>
      ingestionJobQueryOptions(workspaceId, row.jobId),
    ),
  });
  return buildStatuses(
    results ?? [],
    queries.map((query) => query.data ?? null),
  );
}

export function statusFromJob(job: IngestionJobResult | null): BatchRowStatus {
  if (!job) return "queued";
  // An expander (zip/folder/git) job succeeds the moment its children are
  // queued, but the batch row stands for the whole fan-out — so it reports
  // the children's state, not its own. Reporting "succeeded" here is what
  // made a 215-file zip read "1/1 done · 100%" seconds after submission
  // while the actual uploads ran for hours.
  if (job.kind !== "expanded") return job.kind;
  if (hasPendingChildren(job.children)) return "running";
  return job.children.failed > 0 && job.children.succeeded === 0
    ? "failed"
    : "succeeded";
}

function rowFromJob(
  url: string,
  jobId: string,
  deduped: boolean,
  job: IngestionJobResult | null,
): BatchRow {
  const base = { url, jobId, deduped, status: statusFromJob(job) };
  if (!job) return base;
  switch (job.kind) {
    case "succeeded":
      return {
        ...base,
        artifactId: job.result.artifactId,
        extractGraph: job.result.extractedGraph,
        stats: job.result.stats,
        durationMs: job.result.durationMs,
        storageBytes: job.result.storageBytes,
      };
    case "failed":
    case "canceled":
      return { ...base, message: job.error.message };
    case "expanded":
      return { ...base, children: job.children };
    case "queued":
    case "running":
      return {
        ...base,
        progress: job.progress,
        extractGraph: job.extractGraph,
        startedAtMs: job.startedAtMs ?? job.createdAtMs,
      };
  }
  return base;
}

function buildStatuses(
  results: BatchIngestItemResult[],
  jobData: (IngestionJobResult | null)[],
): BatchJobStatuses {
  const byJobId = new Map<string, IngestionJobResult | null>();
  results
    .filter((row) => row.ok)
    .forEach((row, index) => {
      byJobId.set(row.jobId, jobData[index] ?? null);
    });

  const rows: BatchRow[] = results.map((row) =>
    row.ok
      ? rowFromJob(
          row.url,
          row.jobId,
          row.deduped,
          byJobId.get(row.jobId) ?? null,
        )
      : {
          url: row.url,
          jobId: null,
          deduped: false,
          status: "error",
          message: row.message,
        },
  );
  return { rows, aggregate: toAggregate(rows) };
}

const EMPTY_AGGREGATE: BatchAggregate = {
  total: 0,
  done: 0,
  succeeded: 0,
  failed: 0,
  running: 0,
};

const addAggregates = (
  a: BatchAggregate,
  b: BatchAggregate,
): BatchAggregate => ({
  total: a.total + b.total,
  done: a.done + b.done,
  succeeded: a.succeeded + b.succeeded,
  failed: a.failed + b.failed,
  running: a.running + b.running,
});

/**
 * An expander row counts for its whole fan-out, not for one job — a zip of
 * 215 files contributes 215 to the denominator so the top-line bar tracks
 * real work remaining. `total` comes from the children actually linked by
 * `parent_job_id` (a child that deduped onto a pre-existing job isn't
 * relinked), which is what lets the bar still reach 100%.
 */
const expanderContribution = (
  children: IngestionJobChildCounts,
): BatchAggregate => ({
  total: children.total,
  done: children.succeeded + children.failed + children.canceled,
  succeeded: children.succeeded,
  failed: children.failed,
  running: children.running,
});

const rowContribution = (row: BatchRow): BatchAggregate => {
  // A zero-child expander (empty archive, or a counts query that couldn't
  // run) falls back to counting as the single row it is, rather than
  // vanishing from the denominator.
  if (row.children && row.children.total > 0) {
    return expanderContribution(row.children);
  }
  const terminal =
    row.status === "succeeded" ||
    row.status === "failed" ||
    row.status === "canceled" ||
    row.status === "error";
  return {
    total: 1,
    done: terminal ? 1 : 0,
    succeeded: row.status === "succeeded" ? 1 : 0,
    failed: row.status === "failed" || row.status === "error" ? 1 : 0,
    running: row.status === "running" ? 1 : 0,
  };
};

export function toAggregate(rows: BatchRow[]): BatchAggregate {
  return rows.map(rowContribution).reduce(addAggregates, EMPTY_AGGREGATE);
}
