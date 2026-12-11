import * as React from "react";
import type {
  IngestionJobListItem,
  IngestionJobProgress,
} from "~/server/services";
import type { RunState } from "./types";

export type VisibleRunningJob = {
  jobId: string;
  startedAt: number;
  extractGraph: boolean;
  progress: IngestionJobProgress | null;
};

export const useVisibleRunningJob = (
  run: RunState,
  currentRunningJob: IngestionJobListItem | null,
): VisibleRunningJob | null =>
  React.useMemo(() => {
    if (run.kind === "running" && run.status === "running") {
      return {
        jobId: run.jobId,
        startedAt: run.startedAt,
        extractGraph: run.extractGraph,
        progress: run.progress,
      };
    }
    if (currentRunningJob) {
      return {
        jobId: currentRunningJob.jobId,
        startedAt: Date.parse(
          currentRunningJob.startedAt ?? currentRunningJob.createdAt,
        ),
        extractGraph: currentRunningJob.extractGraph,
        progress: null,
      };
    }
    return null;
  }, [currentRunningJob, run]);
