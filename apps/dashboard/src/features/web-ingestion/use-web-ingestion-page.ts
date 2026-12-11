import { useNavigate } from "@tanstack/react-router";
import * as React from "react";
import type { IngestionFormValues } from "./form-schema";
import type { WebIngestionSearch } from "./search-params";
import { useIngestionRun } from "./use-ingestion-run";
import { useVisibleRunningJob } from "./use-visible-running-job";
import { useWebIngestionCancel } from "./use-web-ingestion-cancel";
import { useWebIngestionRecent } from "./use-web-ingestion-recent";

export function useWebIngestionPage(
  workspaceId: string,
  search: WebIngestionSearch,
) {
  const navigate = useNavigate({ from: "/ingestion" });
  const replaceUrlJob = React.useCallback(
    (jobId: string | undefined) => {
      navigate({
        search: (prev: WebIngestionSearch) => ({ ...prev, job: jobId }),
        replace: true,
      });
    },
    [navigate],
  );

  const { run, start, cancel, canceling, reset } = useIngestionRun({
    workspaceId,
    urlJobId: search.job,
    replaceUrlJob,
  });

  const recentState = useWebIngestionRecent(workspaceId, run);
  const currentRunningJob =
    recentState.recentJobs.find((job) => job.status === "running") ?? null;
  const visibleRunningJob = useVisibleRunningJob(run, currentRunningJob);
  const { cancelingJobId, handleCancelJob } = useWebIngestionCancel(
    workspaceId,
    run,
    cancel,
    recentState.refreshRecentJobs,
  );

  const handleSubmit = React.useCallback(
    (values: IngestionFormValues) => start(values, workspaceId),
    [start, workspaceId],
  );

  return {
    run,
    reset,
    cancel,
    canceling,
    cancelingJobId,
    recent: recentState.recent,
    recentLoading: recentState.recentLoading,
    recentJobs: recentState.recentJobs,
    recentJobsLoading: recentState.recentJobsLoading,
    handleSubmit,
    handleCancelJob,
    visibleRunningJob,
  };
}
