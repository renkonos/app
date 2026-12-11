import type { IngestionJobListItem } from "~/server/services";
import type { IngestionMode } from "./search-params";
import type { RunState } from "./types";

/** Bucket jobs for the rail — `finishedAt` wins over a stale `status`. */
export function ingestionJobBucket(
  job: IngestionJobListItem,
): "queued" | "running" | "terminal" {
  if (job.finishedAt) return "terminal";
  if (job.status === "queued") return "queued";
  if (job.status === "running") return "running";
  return "terminal";
}

/** True when a job is still waiting to run or actively processing. */
export const isUnprocessedIngestionJob = (job: IngestionJobListItem): boolean =>
  ingestionJobBucket(job) !== "terminal";

type SurfacedIngestionJobIdsInput = {
  sessionJobIds: string[];
  recentJobs: IngestionJobListItem[];
  mode: IngestionMode;
  urlJobId?: string;
  runKind: RunState["kind"];
};

/**
 * Terminal job ids already rendered in the main column. Active (queued/running)
 * session jobs stay visible in the rail so the queue is never empty while work
 * is in flight.
 */
export function surfacedIngestionJobIds(
  input: SurfacedIngestionJobIdsInput,
): string[] {
  const recentById = new Map(
    input.recentJobs.map((job) => [job.jobId, job] as const),
  );
  const ids = new Set<string>();

  for (const jobId of input.sessionJobIds) {
    const job = recentById.get(jobId);
    if (job && !isUnprocessedIngestionJob(job)) {
      ids.add(jobId);
    }
  }

  if (
    input.mode === "single" &&
    (input.runKind === "success" || input.runKind === "error") &&
    input.urlJobId
  ) {
    ids.add(input.urlJobId);
  }

  return [...ids];
}
