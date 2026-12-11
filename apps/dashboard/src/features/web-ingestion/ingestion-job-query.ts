import { hasPendingChildren } from "@renkonos/core";
import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { fetchServerValue } from "~/server/response";
import {
  cancelIngestionJob,
  getIngestionJob,
  type IngestionJobResult,
} from "~/server/services";

const JOB_POLL_MS = 1_000;

export const ingestionJobKey = (workspaceId: string, jobId: string) =>
  ["ingestion", "job", workspaceId, jobId] as const;

/**
 * An expander job is terminal in its own right the moment it fans out, but
 * the work it represents isn't — keep polling it while any child is still
 * queued or running, otherwise the batch rail freezes on the snapshot taken
 * seconds after submission.
 */
const isJobActive = (job: IngestionJobResult | null | undefined): boolean =>
  job?.kind === "expanded"
    ? hasPendingChildren(job.children)
    : job?.kind === "queued" || job?.kind === "running";

/**
 * Single source of truth for polling one ingestion job until terminal.
 * Single mode consumes it via `useQuery`, batch/upload via `useQueries`;
 * cancel writes back through the same key, so every surface converges on
 * one cache entry per job.
 */
export const ingestionJobQueryOptions = (workspaceId: string, jobId: string) =>
  queryOptions({
    queryKey: ingestionJobKey(workspaceId, jobId),
    queryFn: () =>
      fetchServerValue<IngestionJobResult | null>(
        () => getIngestionJob({ data: { workspaceId, jobId } }),
        null,
      ),
    refetchInterval: (query) =>
      isJobActive(query.state.data) ? JOB_POLL_MS : false,
  });

/** Cancels a job and writes the terminal result into the shared job cache. */
export function useCancelIngestionJob(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation<IngestionJobResult | null, Error, { jobId: string }>({
    mutationFn: ({ jobId }) =>
      fetchServerValue<IngestionJobResult | null>(
        () => cancelIngestionJob({ data: { workspaceId, jobId } }),
        null,
      ),
    onSuccess: (result, { jobId }) => {
      if (result) {
        qc.setQueryData(ingestionJobKey(workspaceId, jobId), result);
      }
      toast.message("Ingestion job canceled.");
    },
  });
}
