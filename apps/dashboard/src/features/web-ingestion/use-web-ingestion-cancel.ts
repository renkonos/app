import * as React from "react";
import { useCancelIngestionJob } from "./ingestion-job-query";
import type { RunState } from "./types";

export function useWebIngestionCancel(
  workspaceId: string,
  run: RunState,
  cancel: () => Promise<void>,
  refreshRecentJobs: () => Promise<void>,
) {
  const cancelJob = useCancelIngestionJob(workspaceId);
  const cancelJobAsync = cancelJob.mutateAsync;
  const [cancelingJobId, setCancelingJobId] = React.useState<string | null>(
    null,
  );

  const handleCancelJob = React.useCallback(
    async (jobId: string) => {
      setCancelingJobId(jobId);
      try {
        if (run.kind === "running" && run.jobId === jobId) {
          await cancel();
        } else {
          await cancelJobAsync({ jobId });
        }
        await refreshRecentJobs();
      } finally {
        setCancelingJobId(null);
      }
    },
    [cancel, cancelJobAsync, refreshRecentJobs, run],
  );

  return { cancelingJobId, handleCancelJob };
}
