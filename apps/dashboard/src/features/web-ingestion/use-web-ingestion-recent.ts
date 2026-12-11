import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { fetchServerList } from "~/server/response";
import {
  type IngestionJobListItem,
  listIngestionJobs,
  listRecentWebArtifacts,
} from "~/server/services";
import type { RunState } from "./types";

const RECENT_POLL_ACTIVE_MS = 2_000;
const RECENT_POLL_IDLE_MS = 15_000;

export const recentJobsKey = (workspaceId: string) =>
  ["recent-jobs", workspaceId] as const;

export const recentArtifactsKey = (workspaceId: string) =>
  ["recent-artifacts", workspaceId] as const;

const hasActiveJob = (jobs: IngestionJobListItem[] | undefined): boolean =>
  (jobs ?? []).some(
    (job) => job.status === "queued" || job.status === "running",
  );

/**
 * Recent-artifacts + recent-jobs rails. The jobs query polls activity-aware
 * (fast while any listed job is queued/running, slow otherwise) so batch and
 * upload runs keep the rail fresh too; terminal transitions of the single-mode
 * run invalidate immediately.
 */
export function useWebIngestionRecent(workspaceId: string, run: RunState) {
  const qc = useQueryClient();

  const recentArtifactsQuery = useQuery({
    queryKey: recentArtifactsKey(workspaceId),
    queryFn: () =>
      fetchServerList(() =>
        listRecentWebArtifacts({ data: { workspaceId, limit: 5 } }),
      ),
  });

  const recentJobsQuery = useQuery({
    queryKey: recentJobsKey(workspaceId),
    queryFn: () =>
      fetchServerList(() =>
        listIngestionJobs({ data: { workspaceId, limit: 6 } }),
      ),
    refetchInterval: (query) =>
      hasActiveJob(query.state.data)
        ? RECENT_POLL_ACTIVE_MS
        : RECENT_POLL_IDLE_MS,
  });

  const lastSuccessId = run.kind === "success" ? run.result.artifactId : null;
  React.useEffect(() => {
    if (!lastSuccessId) return;
    void qc.invalidateQueries({ queryKey: recentArtifactsKey(workspaceId) });
  }, [lastSuccessId, qc, workspaceId]);

  const runKind = run.kind;
  React.useEffect(() => {
    if (runKind === "idle") return;
    void qc.invalidateQueries({ queryKey: recentJobsKey(workspaceId) });
  }, [runKind, qc, workspaceId]);

  const refreshRecentJobs = React.useCallback(async () => {
    await qc.invalidateQueries({ queryKey: recentJobsKey(workspaceId) });
  }, [qc, workspaceId]);

  return {
    recent: recentArtifactsQuery.data ?? [],
    recentLoading: recentArtifactsQuery.isLoading,
    recentJobs: recentJobsQuery.data ?? [],
    recentJobsLoading: recentJobsQuery.isLoading,
    refreshRecentJobs,
  };
}
