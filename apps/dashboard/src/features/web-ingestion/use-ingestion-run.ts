import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import { toast } from "sonner";
import { fetchEnqueueIngestWebResult } from "~/server/response";
import {
  type EnqueueIngestWebResult,
  enqueueIngestWeb,
  type IngestionJobResult,
} from "~/server/services";
import type { IngestionFormValues } from "./form-schema";
import {
  ingestionJobKey,
  ingestionJobQueryOptions,
  useCancelIngestionJob,
} from "./ingestion-job-query";
import type { RunState } from "./types";
import { toRunState } from "./use-ingestion-run-helpers";
import { recentJobsKey } from "./use-web-ingestion-recent";

export type UseIngestionRunOptions = {
  workspaceId: string;
  /** Active job id — single-sourced from the route's `?job=` search param. */
  urlJobId?: string;
  replaceUrlJob?: (jobId: string | undefined) => void;
};

type UseIngestionRunResult = {
  run: RunState;
  start: (values: IngestionFormValues, workspaceId: string) => void;
  cancel: () => Promise<void>;
  canceling: boolean;
  reset: () => void;
};

type IngestVars = {
  values: IngestionFormValues;
  workspaceId: string;
};

type ReplaceUrlJob = (jobId: string | undefined) => void;

export function useIngestionRun(
  options: UseIngestionRunOptions,
): UseIngestionRunResult {
  const { workspaceId, urlJobId, replaceUrlJob } = options;
  const { enqueueMutation, start } = useIngestionEnqueue(replaceUrlJob);

  // The URL is the source of truth; the mutation result only bridges the
  // render(s) between enqueue success and the router applying `?job=`.
  const enqueuedJobId = enqueueMutation.data?.ok
    ? enqueueMutation.data.jobId
    : undefined;
  const activeJobId = urlJobId ?? enqueuedJobId;

  const jobQuery = useQuery({
    ...ingestionJobQueryOptions(workspaceId, activeJobId ?? ""),
    enabled: Boolean(activeJobId),
  });
  useMissingUrlJobToast(urlJobId, jobQuery, replaceUrlJob);

  const { cancel, canceling } = useActiveJobCancel(workspaceId, activeJobId);

  const enqueueDeduped =
    enqueueMutation.data?.ok === true &&
    enqueueMutation.data.deduped &&
    enqueueMutation.data.jobId === activeJobId;

  const run = toRunState({
    enqueueError: enqueueMutation.error,
    enqueuePending: enqueueMutation.isPending,
    enqueueSubmittedAt: enqueueMutation.submittedAt,
    pendingExtractGraph:
      enqueueMutation.variables?.values.extractGraph ?? false,
    jobResult: jobQuery.data ?? null,
    jobError: jobQuery.error,
    enqueueDeduped,
    canceling,
  });

  const reset = React.useCallback(() => {
    replaceUrlJob?.(undefined);
    enqueueMutation.reset();
  }, [replaceUrlJob, enqueueMutation]);

  return { run, start, cancel, canceling, reset };
}

/** Optimistic cache seed so the run panel flips to "queued" without a fetch. */
const seedQueuedJob = (
  jobId: string,
  values: IngestionFormValues,
): IngestionJobResult => ({
  kind: "queued",
  jobId,
  url: values.url,
  title: values.title || undefined,
  extractGraph: values.extractGraph,
  createdAtMs: Date.now(),
  startedAtMs: null,
  progress: null,
});

function applyEnqueueSuccess(
  qc: QueryClient,
  result: EnqueueIngestWebResult,
  variables: IngestVars,
  replaceUrlJob?: ReplaceUrlJob,
): void {
  if (!result.ok) {
    toast.error(result.error.message);
    return;
  }
  if (result.deduped) {
    toast.info("Using the ingestion already queued for this URL.");
  }
  qc.setQueryData(
    ingestionJobKey(variables.workspaceId, result.jobId),
    seedQueuedJob(result.jobId, variables.values),
  );
  void qc.invalidateQueries({ queryKey: recentJobsKey(variables.workspaceId) });
  replaceUrlJob?.(result.jobId);
}

function useIngestionEnqueue(replaceUrlJob?: ReplaceUrlJob) {
  const qc = useQueryClient();
  const enqueueMutation = useMutation<
    EnqueueIngestWebResult,
    Error,
    IngestVars
  >({
    mutationFn: ({ values, workspaceId }) =>
      fetchEnqueueIngestWebResult(() =>
        enqueueIngestWeb({
          data: {
            workspaceId,
            url: values.url,
            title: values.title || undefined,
            extractGraph: values.extractGraph,
            chunkSize: values.chunkSize,
            chunkOverlap: values.chunkOverlap,
            embeddingProvider: values.embeddingProvider,
            embeddingModel: values.embeddingModel,
          },
        }),
      ),
    onSuccess: (result, variables) =>
      applyEnqueueSuccess(qc, result, variables, replaceUrlJob),
  });

  const start = React.useCallback(
    (values: IngestionFormValues, workspaceId: string) => {
      if (enqueueMutation.isPending) {
        toast.message("Already submitting…");
        return;
      }
      enqueueMutation.mutate({ values, workspaceId });
    },
    [enqueueMutation],
  );

  return { enqueueMutation, start };
}

type JobQuerySnapshot = {
  isSuccess: boolean;
  data: IngestionJobResult | null | undefined;
};

/**
 * A `?job=` that resolves to nothing (expired or foreign id) is dropped
 * with a toast — same semantics the old hydration effect provided.
 */
function useMissingUrlJobToast(
  urlJobId: string | undefined,
  jobQuery: JobQuerySnapshot,
  replaceUrlJob?: ReplaceUrlJob,
): void {
  const jobMissing =
    Boolean(urlJobId) && jobQuery.isSuccess && jobQuery.data === null;
  React.useEffect(() => {
    if (!jobMissing) return;
    toast.error("Could not load that ingestion job.");
    replaceUrlJob?.(undefined);
  }, [jobMissing, replaceUrlJob]);
}

/** Cancel for the page's active job, guarded by its cached terminal state. */
function useActiveJobCancel(
  workspaceId: string,
  activeJobId: string | undefined,
) {
  const qc = useQueryClient();
  const cancelMutation = useCancelIngestionJob(workspaceId);
  const cancelAsync = cancelMutation.mutateAsync;

  const cancel = React.useCallback(async () => {
    if (!activeJobId) {
      toast.message("No ingestion job is active.");
      return;
    }
    const job = qc.getQueryData<IngestionJobResult | null>(
      ingestionJobKey(workspaceId, activeJobId),
    );
    if (job?.kind !== "queued" && job?.kind !== "running") {
      toast.message("That ingestion job is no longer cancelable.");
      return;
    }
    await cancelAsync({ jobId: activeJobId });
  }, [activeJobId, qc, workspaceId, cancelAsync]);

  return { cancel, canceling: cancelMutation.isPending };
}
